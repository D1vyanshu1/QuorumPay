# QuorumPay

**A crash-fault-tolerant peer-to-peer payment ledger, replicated across 5 nodes with Raft consensus written from scratch.**

![C++17](https://img.shields.io/badge/C%2B%2B-17-blue.svg)
![Build](https://img.shields.io/badge/build-CMake-informational.svg)
![Consensus](https://img.shields.io/badge/consensus-Raft-orange.svg)
![Signatures](https://img.shields.io/badge/signatures-Ed25519-green.svg)
![Platform](https://img.shields.io/badge/platform-Linux-lightgrey.svg)

Clients create accounts and send **Ed25519-signed transfers** to any node. The cluster agrees on a single
order of transactions with **Raft**. Every node applies that order to a **deterministic state machine**,
so all replicas hold identical balances. The ledger keeps working as long as a majority (3 of 5) of
nodes is up. It survives crashes, restarts and network partitions without losing an acknowledged
payment or applying one twice.

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [How a Payment Flows](#how-a-payment-flows)
- [Design Decisions](#design-decisions)
- [Transactions & Validation](#transactions--validation)
- [Persistence & Recovery](#persistence--recovery)
- [Getting Started](#getting-started)
- [Usage](#usage)
- [Fault Injection & Demos](#fault-injection--demos)
- [Testing](#testing)
- [Benchmarks](#benchmarks)
- [Project Structure](#project-structure)
- [What I'd Do Next](#what-id-do-next)
- [Scope & Limitations](#scope--limitations)

---

## Features

| Area | What it does |
|---|---|
| **Consensus** | Raft leader election, log replication, commit rules, **pre-vote**, a no-op entry on election, all written from scratch |
| **Consistency** | Linearizable writes; **linearizable reads via ReadIndex**; exactly-once submission via nonce + `tx_id` |
| **Security** | Ed25519-signed transactions, per-account nonces (stop replays), `chain_id` + domain-separated signing bytes |
| **Durability** | Write-ahead log with CRC32, **group-commit fsync**, crash-safe atomic metadata writes |
| **Compaction** | Snapshots, log compaction, and chunked `InstallSnapshot` for followers that fall far behind |
| **Networking** | Single-threaded **epoll** event loop, non-blocking sockets, length-prefixed **protobuf** framing, reconnect with backoff + jitter |
| **Fault injection** | Kill / restart / partition / heal any node at runtime from a Python harness |
| **Verification** | Deterministic Raft simulator, Jepsen-style history checker, chaos testing, cross-node balance-hash comparison |
| **Tooling** | `ledger-cli` (wallet + client), `ledger-admin`, cluster manager, benchmark and plotting scripts |

---

## Architecture

```
                 ┌──────────────────────── Node process ───────────────────────────┐
  ledger-cli ───▶│  Client port ──▶ ClientService ──┐                               │
  (signs txs)    │                                  ▼                               │
                 │  Peer port  ◀──▶ PeerManager ◀──▶ RaftCore (pure logic, no I/O)  │
  harness ──────▶│  (admin cmds)    + FaultFilter       │  Ready{persist, send,    │
  (kill/part.)   │                                      │        apply, snapshot}  │
                 │                                      ▼                           │
                 │                 Storage (MetaStore, WAL, SnapshotStore)          │
                 │                                      │ committed entries         │
                 │                                      ▼                           │
                 │                 StateMachine (accounts, nonces, history)         │
                 │                                                                  │
                 │  Everything runs on ONE event-loop thread (epoll + timerfd)      │
                 └──────────────────────────────────────────────────────────────────┘
```

The five nodes form a **full mesh**. Each pair of nodes uses two TCP connections, one dialed in each direction.

```mermaid
graph LR
    N1((Node 1)) --- N2((Node 2))
    N1 --- N3((Node 3))
    N1 --- N4((Node 4))
    N1 --- N5((Node 5))
    N2 --- N3
    N2 --- N4
    N2 --- N5
    N3 --- N4
    N3 --- N5
    N4 --- N5
    C[ledger-cli] -.-> N1
```

**Module layering** (enforced by CMake: a module can only include headers from the libraries it links):

```
common ◀── crypto ◀── ledger
common ◀── raft                 (raft never sees net/ or storage/)
common ◀── net
crypto ◀── storage
all    ◀── server (ledger-node)
```

---

## How a Payment Flows

```mermaid
sequenceDiagram
    participant C as ledger-cli
    participant F as Follower
    participant L as Leader
    participant P as Other followers
    C->>F: Transfer(alice → bob, 30, nonce 7, sig)
    F-->>C: NOT_LEADER (hint = Leader)
    C->>L: Transfer(...)
    L->>L: pre-validate, append to log, fsync
    L->>P: AppendEntries
    P->>P: append to WAL, fsync
    P-->>L: success
    Note over L: majority stored it → committed
    L->>L: apply to state machine
    L-->>C: TxResult{OK, index}
```

1. The client signs the transfer locally. The private key never leaves the client.
2. A follower that receives the request redirects the client to the leader.
3. The leader appends the transaction to its log and replicates it with `AppendEntries`.
4. Once a **majority** has stored the entry durably, it is **committed**.
5. Every node applies committed entries **in log order**. The leader replies to the client with the result.

---

## Design Decisions

1. **`RaftCore` is pure logic with no I/O** (in the style of etcd/raft). It takes inputs (`step(msg)`, `tick()`,
   `propose()`, `read_index()`) and returns a `Ready` batch that says what to persist, what to send, and what
   to apply. The node does the actual I/O. This means Raft can be tested **deterministically** in a
   simulated network with a virtual clock and seeded randomness.
2. **One event-loop thread per node.** Networking, Raft and apply all run on one thread, so there are no
   locks and no data races inside the consensus code. The trade-off is a lower throughput ceiling in exchange for
   code that is much easier to reason about.
3. **Deterministic state machine.** There is no wall-clock time, randomness or hash-map iteration order in the apply
   path. Accounts live in a `std::map` and are serialized in sorted order. The same log therefore produces
   the same state hash on every node.
4. **A newly elected leader appends a no-op entry.** This lets it commit entries from earlier terms (Raft §5.4.2), and ReadIndex
   needs it.
5. **No transport-level retries.** Raft already tolerates lost messages, so the network layer simply drops
   messages it can't deliver.
6. **Sign canonical bytes, not protobuf bytes.** Protobuf serialization isn't guaranteed to be canonical, so
   signatures cover a fixed, hand-written encoding with a domain-separation prefix.

---

## Transactions & Validation

Two transaction types: `CREATE_ACCOUNT` (signed by the new key itself, as proof that the creator holds it) and `TRANSFER`.

Every node runs this pipeline on every committed entry, in log order:

| Step | Check | Failure status | Nonce consumed? |
|---|---|---|---|
| 1 | Well-formed (name rules, amount > 0, sender ≠ receiver, chain_id) | `MALFORMED` | No |
| 2 | Sender exists / name is free | `UNKNOWN_ACCOUNT` / `DUPLICATE_ACCOUNT` | No |
| 3 | Signature is valid | `BAD_SIGNATURE` | No |
| 4 | `nonce == next_nonce` | `BAD_NONCE` | No |
| 5 | Receiver exists | `UNKNOWN_RECEIVER` | Yes |
| 6 | Enough balance, no overflow | `INSUFFICIENT_FUNDS` / `OVERFLOW` | Yes |
| 7 | Debit, credit, `next_nonce++` | `OK` | Yes |

A nonce is consumed only after the transaction is **proven to come from the sender**. This means nobody can burn
another account's nonces by sending unsigned or badly signed transactions. Total supply stays constant: money enters only through
transfers from the genesis faucet account.

---

## Persistence & Recovery

```
data/node-N/
├── meta                       # currentTerm + votedFor + CRC (atomic: tmp → fsync → rename → fsync dir)
├── wal/00000000000000000001.log ...   # 64 MB segments of [len][crc32][type][term][index][payload]
├── snap/snap-<index>-<term>.snap      # newest 2 kept; header + ledger state + SHA-256
├── genesis_hash               # the genesis this log was written against
└── node.log                   # JSON-lines event log
```

- **Torn writes:** on startup the WAL is scanned and cut at the first record that is cut short, fails its CRC, or
  doesn't continue the log (index + 1, term not decreasing).
- **Group commit:** all records produced in one event-loop iteration are fsynced **once**, before any acknowledgment is
  sent (`"fsync": "batch"`; also `entry` and the unsafe `none`, for benchmarks).
- **Recovery:** load `meta`, then the newest valid snapshot (falling back to the older one if it is damaged), then
  replay the WAL after it into the Raft log. The node rejoins as a follower and learns `commitIndex` from the leader.
  A node refuses to start on a different `genesis.json` than its log was written with (`tools/cluster.py wipe` resets it).
- **Snapshots** are taken every 1000 applied entries (or `ledger-admin --node N snapshot`). Raft keeps the last 100
  entries before the snapshot for slightly-lagging followers; WAL segments are deleted up to the *older* kept snapshot,
  so the fallback always has its log. A follower that falls behind the compacted log receives the snapshot in 1 MB
  `InstallSnapshot` chunks.

---

## Getting Started

### Prerequisites

Linux, a C++17 compiler, CMake ≥ 3.16, protobuf, libsodium and Python 3.

```sh
sudo apt install -y build-essential cmake protobuf-compiler libprotobuf-dev libsodium-dev python3
```

GoogleTest and nlohmann/json are downloaded automatically by CMake.

### Build & test

```sh
cmake -S . -B build
cmake --build build -j
ctest --test-dir build --output-on-failure
```

Sanitizer build (AddressSanitizer + UndefinedBehaviorSanitizer):

```sh
cmake -S . -B build-asan -DLEDGER_SANITIZE=ON -DCMAKE_BUILD_TYPE=Debug
cmake --build build-asan -j && ctest --test-dir build-asan
```

The build produces:

| Binary | Purpose |
|---|---|
| `ledger-node` | One cluster node |
| `ledger-cli` | Wallet and client: keys, accounts, transfers, balances |
| `ledger-admin` | Admin commands: status, block/unblock peers, snapshot |
| `ledger-bench` | Closed-loop load generator used by `tools/bench.py` |

---

## Usage

### Run a local 5-node cluster

```sh
tools/cluster.py start              # start all 5 nodes (logs: data/node-N/node.log)
tools/cluster.py status             # role, term, leader, commit index, state hash per node
tools/cluster.py stop
```

### Send payments

```sh
ledger-cli keygen faucet && tools/make_genesis.py    # one-time genesis setup

ledger-cli create_account alice
ledger-cli create_account bob
ledger-cli fund alice 100
ledger-cli transfer alice bob 30
ledger-cli balance bob                              # linearizable read (ReadIndex)
ledger-cli history alice --limit 10
ledger-cli tx <tx_id>
ledger-cli status --all
```

Global flags: `--config config/cluster.json`, `--node N`, `--timeout ms`.

---

## Fault Injection & Demos

```sh
tools/faults.py kill leader             # SIGKILL: simulates a crash (or: kill 3)
tools/faults.py restart 3               # recovers from WAL + snapshot
tools/faults.py partition 1,2 3,4,5     # split the network
tools/faults.py isolate leader          # cut one node off
tools/faults.py heal
tools/timeline.py                       # all nodes' logs merged by time: watch it unfold

tools/chaos.py --duration 300 --seed 7  # random faults under load, then the checker
python3 tools/demos/demo_partition.py   # each demo starts its own cluster and checks its claims
```

| Demo | What it shows |
|---|---|
| **Double spend** (`tools/demos/demo_double_spend.py`) | Two conflicting transfers with the same nonce are sent to different nodes at the same moment, and exactly one commits. An overdraft fails but still uses its nonce. Resending a payment returns its original result (the money moves once); a tampered one fails `BAD_SIGNATURE`. All 5 nodes end with identical state hashes. |
| **Leader failure** (`tools/demos/demo_leader_failure.py`) | The leader is killed while transfers are running. A new leader is elected (≈250 ms on localhost), clients retry, and no acknowledged transaction is lost or applied twice (checked by the checker). The old leader recovers from its WAL and catches up. |
| **Network partition** (`tools/demos/demo_partition.py`) | The leader ends up on the minority side: it accepts a write but can't commit it, and refuses reads rather than risk stale data. The majority elects a new leader and keeps going. After healing, the old leader steps down and its uncommitted write is replaced. Then a follower cut off alone comes back without disturbing the leader (pre-vote). |

---

## Testing

| Layer | Location | What it covers |
|---|---|---|
| Unit | `tests/unit/` | Framing, connections, peer manager, config, crypto, state machine, WAL |
| Simulation | `tests/sim/` | Deterministic Raft runs with seeded drops, delays and partitions. Checks election safety, log matching and leader completeness |
| Integration | `tests/integration/` | Real 5-process clusters on localhost |
| Consistency | `tools/workload.py` + `tools/checker.py` | Jepsen-style: records every client operation (ok / fail / unknown) and checks that every acknowledged transfer is in the ledger exactly once, nothing that failed took effect, an independent Python model of the rules reproduces the balances, money is conserved, and no nonce was spent twice. (It checks acknowledged writes and final state, not the linearizability of reads.) |
| Chaos | `tools/chaos.py` | Seeded random kills, leader kills, partitions and heals under load for N minutes, then the checker |

```sh
ctest --test-dir build                          # unit + simulation tests
python3 tests/integration/test_network.py       # end-to-end on real processes (also: election,
                                                # replication, client, persistence, snapshot, chaos)
```

---

## Benchmarks

Measured on one laptop (i5-1035G1, NVMe), 5 nodes and the load generator sharing one machine and one disk, so
read these as **relative** numbers. Rare multi-second pauses were traced to synchronous fsync on the event loop (see `docs/benchmarks.md`, sections 1 and 9). Every configuration ran 3 times from a fresh cluster; the table shows medians.

| # | Experiment | Result |
|---|---|---|
| B1 | Commit latency vs. load | **p50 5.6 ms** with 1 client; **~1,000 tx/s** (median; 1,826 peak) at 16 clients with p50 11 ms; saturates beyond that (single event-loop thread per node) |
| B2 | Batching (`max_entries_per_append`) | 64 entries per `AppendEntries` is **7.8×** the throughput of 1 (1,328 vs 171 tx/s) |
| B3 | fsync policy | group commit is **4.7×** per-entry fsync (997 vs 213 tx/s); skipping fsync (unsafe) would be a further 2.9× |
| B4 | Recovery time | restart a node on a 105k-entry log: **7.7 s** replaying the WAL vs **0.27 s** from a snapshot (28×) |
| B5 | Failover (50 leader kills) | median **310 ms** kill → first commit; 46 of 50 under 600 ms, 49 of 50 under 1 s. The slow one (5.5 s) is an fsync stall on the single event-loop thread: with the data on RAM, 36 of 36 kills finished under 461 ms |
| B6 | Pre-vote | an isolated node rejoining causes a disruptive election in **0 of 3** runs with pre-vote vs **3 of 3** without (term inflation 0 vs 44) |

![B1](docs/img/b1_latency_throughput.png)
![B5](docs/img/b5_failover.png)

```sh
python3 tools/bench.py && python3 tools/plot.py     # results → results/bench/, graphs → docs/img/
python3 tools/bench.py --only B3 --reps 3           # one experiment
```

Full methodology, all tables and graphs, and the caveats: [`docs/benchmarks.md`](docs/benchmarks.md).

---

## Project Structure

```
QuorumPay/
├── proto/             # protobuf messages: peer, raft, ledger, client, envelope
├── config/            # cluster.json (5 nodes), genesis.json (faucet)
├── src/
│   ├── common/        # types, config loading, structured logger
│   ├── crypto/        # Ed25519 keys/sign/verify, SHA-256, CRC32
│   ├── ledger/        # transactions, accounts, state machine, state hash
│   ├── raft/          # RaftCore, log, progress tracking, ReadIndex (no I/O)
│   ├── storage/       # MetaStore, WAL, snapshots, fsync helpers
│   ├── net/           # epoll loop, framing, connections, peer mesh, fault filter
│   ├── server/        # ledger-node: wires everything together
│   └── client/        # ledger-cli, ledger-admin, ledger-bench, keystore, retry/redirect library
├── tests/             # unit/, sim/, integration/
├── tools/             # cluster manager, faults, workload, checker, chaos, bench, demos
└── docs/              # design, Raft notes, protocol formats, benchmarks
```

Documentation: [`docs/design.md`](docs/design.md) (architecture, decisions, trade-offs),
[`docs/protocol.md`](docs/protocol.md) (wire and file formats), [`docs/raft-notes.md`](docs/raft-notes.md)
(how this maps to the Raft paper), [`docs/benchmarks.md`](docs/benchmarks.md). Full plan:
[`project_details.md`](project_details.md).

---

## What I'd Do Next

1. **Move fsync and snapshot serialization off the event-loop thread**, so a slow disk cannot stall heartbeats and votes (the cause of the rare slow failovers).
2. **Check-quorum / leader lease**: stale leaders step down by themselves; cheaper reads.
3. **Pipelined, persistent client connections** and batched submit (the benchmark client opens a connection per request).
4. **Membership changes** (joint consensus).
5. **Separate the admin hooks** onto an authenticated port; keep account history outside the replicated state so snapshots stay small.
6. **Separate disks / machines** for the nodes, to get production-shaped numbers.

---


## Scope & Limitations

Not included, by design:

- **Byzantine fault tolerance.** Nodes trust each other; signatures protect against forged *client* transactions only.
- **Cluster membership changes.** The 5-node configuration is fixed.
- **TLS between nodes, multi-machine deployment, sharding.**

---

## References

- Diego Ongaro and John Ousterhout, [*In Search of an Understandable Consensus Algorithm (Raft)*](https://raft.github.io/raft.pdf)
- Diego Ongaro, *Consensus: Bridging Theory and Practice* (PhD thesis): pre-vote, ReadIndex
- [etcd/raft](https://github.com/etcd-io/raft): the "pure core + Ready" design
- [Jepsen](https://jepsen.io/): history-based consistency checking
