# Design

How QuorumPay is built, why it is built that way, and what it does not do. For the wire formats and file
formats see [`protocol.md`](protocol.md); for the Raft details see [`raft-notes.md`](raft-notes.md); for
measurements see [`benchmarks.md`](benchmarks.md).

## 1. What the system is

A payment ledger replicated over 5 nodes. Clients sign transfers with Ed25519 keys. The nodes agree on **one
order** of transactions with Raft, and each node applies that order to the same **deterministic state
machine**, so every node ends up with the same balances.

| Property | How it is achieved |
|---|---|
| Survives 2 of 5 nodes failing | Raft needs a majority (3 of 5) to commit |
| No acknowledged payment is lost | A reply is sent only after the entry is applied, which is after a majority fsynced it |
| No payment is applied twice | Per-account nonces + a `tx_id` index: the same signed bytes take effect at most once |
| Reads are never stale (default) | ReadIndex: the leader confirms with a majority that it is still the leader |
| No forged payments | Ed25519 signature over canonical bytes, checked by every node when applying |
| Money is conserved | The only source is the genesis faucet account; every transfer debits and credits the same amount |

## 2. Architecture

```
                 ┌──────────────────────── Node process ───────────────────────────┐
  ledger-cli ───▶│  Client port ──▶ ClientService ──┐                               │
                 │                                  ▼                               │
                 │  Peer port  ◀──▶ PeerManager ◀──▶ RaftCore (pure logic, no I/O)  │
  harness ──────▶│  (admin cmds)    + FaultFilter       │  Ready{persist, send,    │
                 │                                      │        apply, snapshot}  │
                 │                                      ▼                           │
                 │                 Storage (MetaStore, WAL, SnapshotStore)          │
                 │                                      │ committed entries         │
                 │                                      ▼                           │
                 │                 StateMachine (accounts, nonces, history)         │
                 └──────────────────────────────────────────────────────────────────┘
```

Layering is enforced by CMake (a library can only include headers of the libraries it links):

```
common ◀── crypto ◀── ledger
common ◀── raft            raft never sees sockets, files or the ledger
common ◀── net
crypto ◀── storage
all    ◀── server (ledger-node)
```

| Module | Responsibility |
|---|---|
| `common/` | ids, config + genesis loading, structured JSON-lines logger |
| `crypto/` | Ed25519 (libsodium), SHA-256, CRC32, key files |
| `ledger/` | `Transaction`, `AccountStore`, `StateMachine`, state hash |
| `raft/` | `RaftCore`, `RaftLog`, per-follower `Progress`, `ReadIndexTracker`, the `Ready` struct |
| `storage/` | `MetaStore` (term + vote), segmented `Wal`, `SnapshotStore`, atomic file helpers |
| `net/` | epoll `EventLoop`, length-prefixed framing, `Connection`, `PeerManager` (the mesh), `FaultFilter` |
| `server/` | `Node` (wires everything and runs the Ready loop), `ClientService` (ledger API), admin commands |
| `client/` | `ledger-cli`, `ledger-admin`, `ledger-bench`, keystore, redirect/retry client library |

## 3. The Ready loop (the central design choice)

`RaftCore` is a pure state machine in the style of etcd/raft. It has three inputs, `tick()`, `step(msg)` and
`propose(data)`, and one output, a `Ready` batch:

```
Ready { hard_state (term, vote) | entries to store | messages to send | committed entries | reads answered/failed | snapshot }
```

The node runs the same four steps for every batch:

1. **Persist**: write hard state and entries, then **one fsync** for the whole batch.
2. **Send**: only now do messages leave. Raft's rules require that a vote or an entry is durable before any
   message that depends on it is sent.
3. **Apply**: hand committed entries to the state machine, in order.
4. **Answer**: reply to clients whose transaction was applied or whose read became safe.

Why this shape:

- **Deterministic tests.** Since Raft does no I/O and reads no clock, `tests/sim/` drives five cores with a
  virtual clock, a fake network and a seeded RNG. Any failing run replays exactly from its seed.
- **Group commit for free.** Everything that arrives in one event-loop iteration is part of one Ready, so
  100 concurrent proposals cost one fsync, not 100 (see B3 in the benchmarks).
- **One place for ordering rules.** The persist-before-send rule lives in a single function.

## 4. Threading: one thread

Networking, Raft, storage and apply all run on one epoll thread (`timerfd` for the 10 ms tick). No locks, no
data races in consensus code. The price is a throughput ceiling (one core per node; fsync blocks the loop). That
trade is deliberate: correctness of the consensus code matters more than peak tx/s here.

## 5. The ledger

### Transactions
`CREATE_ACCOUNT` (signed by the new key, as proof of possession) and `TRANSFER`. Signatures cover a
**hand-written canonical encoding** (`Transaction::signing_bytes`), never protobuf bytes, because protobuf
serialization is not guaranteed canonical across versions or languages. The encoding starts with a domain
separator and includes `chain_id`, so a signature cannot be replayed on another ledger or reused for another
purpose.

`tx_id = SHA-256(signing_bytes || signature)`.

### The 7-step validation (every node, every committed entry)

| Step | Check | Status on failure | Nonce consumed |
|---|---|---|---|
| 1 | well-formed (names, amount > 0, sender ≠ receiver, chain_id) | `MALFORMED` | no |
| 2 | sender exists / name free | `UNKNOWN_ACCOUNT` / `DUPLICATE_ACCOUNT` | no |
| 3 | signature valid | `BAD_SIGNATURE` | no |
| 4 | `nonce == next_nonce` | `BAD_NONCE` | no |
| 5 | receiver exists | `UNKNOWN_RECEIVER` | yes |
| 6 | enough balance, no overflow | `INSUFFICIENT_FUNDS` / `OVERFLOW` | yes |
| 7 | debit, credit, `next_nonce++` | `OK` | yes |

The nonce is consumed **only after the signature is proven valid**, so nobody can burn another account's
nonces with garbage. A failure at steps 5–6 still consumes the nonce, so a failed transfer cannot be replayed
later when the account happens to have funds.

### Determinism
The apply path uses no wall-clock time, no randomness and no hash-map iteration. Accounts are in a sorted
`std::map`, and the **state hash** (SHA-256 over `last_applied` and every account's name, public key, balance
and next nonce, in name order) is identical on every node that applied the same prefix. History is not hashed:
it is fully determined by the same entries. `status` shows `applied_index` + `state_hash`; equal pairs mean identical state, and
the checker and demos use that to compare nodes.

## 6. Exactly-once submission

A client can time out without knowing whether its transfer committed. The design makes "send it again" always
safe:

1. The client signs once and resends the **same bytes** (`ClusterClient`).
2. The leader first looks the `tx_id` up in its `tx_index`. If it has a final result, that result is returned
   and nothing is proposed.
3. Otherwise it pre-checks, proposes, and records `pending[index] = (client, tx_id, term)`.
4. When the entry at `index` is applied: same term → reply with the ledger's real result; different term →
   the entry was overwritten by a new leader, reply `RETRY`.
5. If the node loses leadership first, it answers `RETRY`. The entry may still commit under the new leader, and
   the resend then finds it in step 2.

Even if two copies of the same bytes were somehow both in the log, the second would fail the nonce check
(`BAD_NONCE`) when applied. The nonce is what makes it safe; the `tx_id` index is what makes the reply the
original result.

## 7. Reads

Default reads are **linearizable via ReadIndex**: the leader records its commit index, confirms leadership with
one round of heartbeats to a majority, waits until its applied index reaches the recorded commit index, then
answers from local state. No log entry per read. `--stale` reads answer from any node's local state and report
`applied_index` so the caller knows how far behind it is.

A new leader answers no read until it has committed an entry of its own term (the no-op it appends on
election), since before that its commit index may lag the previous leader's.

## 8. Persistence and recovery

| File | Content | Written how |
|---|---|---|
| `meta` | `currentTerm`, `votedFor`, CRC | tmp → fsync → rename → fsync dir |
| `wal/*.log` | 64 MB segments of CRC-protected entries | append, fsync per batch |
| `snap/*.snap` | ledger state at an index, SHA-256 trailer | atomic like `meta`; newest 2 kept |
| `genesis_hash` | which genesis the log belongs to | at first start |

- **Torn writes**: at startup the WAL is read in order and cut at the first record that is short, fails its CRC
  or does not continue the log. Everything before it is exactly what was fully written.
- **Recovery** = load `meta`, load the newest valid snapshot (fall back to the older one if damaged), replay
  the WAL after it. The node starts as a follower and learns the commit index from the leader. It then
  re-applies entries up to that index.
- **Snapshots** every 1000 applied entries, plus `ledger-admin snapshot`. `RaftCore` keeps 100 entries before
  the snapshot for slightly-lagging followers. WAL segments are deleted only up to the *older* kept snapshot, so
  the fallback snapshot always has its log. Followers behind the compacted log get the snapshot in 1 MB
  `InstallSnapshot` chunks.
- **Wrong genesis** → refuse to start (balances would differ from the rest of the cluster).

## 9. Networking

Full mesh; each pair uses two TCP connections (one dialed each way), so each side has a simple "I dial, I send"
rule and there is no simultaneous-open race. The dialing side sends `Hello{node_id, cluster_id}` first; the
acceptor drops mismatches. Reconnection uses exponential backoff with jitter. There are **no transport-level
retries**: a message that cannot be delivered is dropped, because Raft already tolerates loss and duplication
and retrying below it would only add stale traffic.

`FaultFilter` sits between the sockets and Raft and drops traffic to/from blocked peers. That is how
`block`/`partition` work at runtime without touching the OS network stack.

## 10. Verification strategy

| Layer | What it proves |
|---|---|
| Unit tests (`tests/unit/`) | framing, connections, config, crypto, state machine, WAL, client service |
| Raft simulator (`tests/sim/`) | election safety, log matching, leader completeness, linearizable reads, ledger consistency, snapshots and restarts, under seeded drops/delays/partitions/crashes |
| Integration (`tests/integration/`) | the same on real processes and TCP |
| Checker (`tools/checker.py`) | every acknowledged transfer is in the ledger exactly once, nothing "failed" took effect, an independent Python model reproduces the balances, supply is conserved |
| Chaos (`tools/chaos.py`) | random kills / partitions / heals under load, then the checker |

The checker is itself tested: `test_chaos.py` feeds it doctored histories (a lost acknowledged write, a
"failed" transfer that happened, a wrong amount, a transfer nobody sent) and requires each to be reported.

## 11. Trade-offs and limitations

- **Single thread per node**: simple and race-free, but fsync, signature verification and snapshot serialization share the one core.
  The ceiling is visible in B1 (throughput stops growing with more clients).
- **fsync on the event loop.** Saving the term and vote (write, fsync, rename, fsync the directory) and the WAL fsync both block
  the loop. On a shared, nearly full SSD an fsync occasionally takes about a second, during which a node sends no heartbeats and
  answers no votes. Measured: 1 of 50 failovers took 5.5 s (4 of 50 in an earlier run); with the data on RAM none did (36 of 36
  under 461 ms). Fixing it means moving fsync off the loop (a persister thread, with sends held until it reports durable).
- **Snapshot serialization on the loop.** The file write is on a thread, but turning the ledger into bytes is not, and a slow batch
  was seen taking 337 ms under load.
- **No check-quorum / leader lease**: a leader cut off from the majority does not step down by itself. It
  cannot commit and cannot serve linearizable reads (they never complete), so safety holds, but it stays
  "leader" until it hears a higher term. Clients time out against it and move on.
- **Fixed membership**: no joint consensus; the 5-node set is static.
- **No Byzantine tolerance**: nodes trust each other. Signatures stop forged *client* transactions only.
- **No TLS, no multi-machine deployment, no sharding.**
- **Admin test hooks** (`block`, `propose`, `read`, `snapshot`) share the client port with no authentication.
  They exist for the fault-injection harness and would be separated (or removed) in a real deployment.
- **Client library opens a connection per request.** Fine for a CLI and for the benchmarks (the cost is
  included in the measured latency), not what a production client would do.
- **History grows without bound** (per-account history lives in the snapshot). A real ledger would keep it
  outside the replicated state.
- **Local benchmarks**: all five nodes and the clients share one machine and one disk, so absolute numbers are
  not production numbers; see [`benchmarks.md`](benchmarks.md).

## 12. What I would do next

1. Move fsync (and snapshot serialization) off the event-loop thread, so a slow disk cannot stall heartbeats and votes.
2. Check-quorum + leader lease reads (cheaper reads, and stale leaders step down).
3. Pipelined/persistent client connections and batched submit in the client library.
4. Joint-consensus membership changes.
5. Move the admin hooks to a separate authenticated port; move history out of the replicated state.
6. Separate disks / machines for the nodes, to get production-shaped numbers.
