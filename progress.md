# QuorumPay: Progress

_Last updated: 2026-12-01_

This file shows **what is built, what is left, and how the working parts fit together today**.
The full design is in [`project_details.md`](project_details.md).

---

## 1. Overall progress

Counted against the **49 "Build" items** in the plan (§8 of `project_details.md`):

```
Overall   [████████████████████████████░░]  ~94%   (46 of 49 build items)
```

```mermaid
pie showData
    title Plan build items
    "Done" : 46
    "Left" : 3
```

> By *effort* it's about **95%**: the system is built, proven under faults, measured (B1–B6) and documented. What's left is optional polish: terminal recordings (asciinema), extra structured-log events, and the stretch goals.

### By plan week

| Week | Topic | Progress | Status |
|---|---|---|---|
| 1 | Foundations: crypto, transactions, state machine | `██████████` 7 / 7 | ✅ done |
| 2 | Raft: leader election + simulator | `██████████` 6 / 6 | ✅ done |
| 3 | Raft: replication, commit, apply, ReadIndex | `██████████` 7 / 7 | ✅ done (RETRY tracking lives in `ClientService`) |
| 4 | Network + node + CLI | `██████████` 9 / 9 | ✅ done (admin commands now live in `server/admin_service`) |
| 5 | Persistence: WAL, snapshots, recovery | `██████████` 7 / 7 | ✅ done |
| 6 | Pre-vote, checker, demos, chaos | `██████████` 6 / 6 | ✅ done |
| 7 | Benchmarks + docs | `██████░░░░` 4 / 7 | ✅ core done: bench + plots + 4 docs + README + resume numbers · ❌ asciinema recordings · ➖ extra log events / `status --all` polish not done · ⏭ stretch goals skipped |

---

## 2. Build order (bottom-up)

We build one layer at a time. Each step adds one idea and ends with something you can run.

```mermaid
flowchart BT
    S1["1. Network<br/>nodes can talk"]:::done
    S2["2. Leader election (simulator)<br/>agree on a leader"]:::done
    S3["3. Election on real cluster<br/>real processes pick a leader"]:::done
    S4["4. Log replication + commit + ReadIndex<br/>agree on a list of entries"]:::done
    S5["5. Ledger: crypto + tx + state machine<br/>what entries mean"]:::done
    S6["6. Client service + ledger-cli<br/>users send money"]:::done
    S7["7. Persistence: WAL + snapshots<br/>survive crashes"]:::done
    S8["8. Pre-vote, checker, demos, chaos<br/>prove it's correct"]:::done
    S9["9. Benchmarks + docs<br/>how fast is it"]:::done
    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7 --> S8 --> S9

    classDef done fill:#2e7d32,color:#fff,stroke:#1b5e20
    classDef next fill:#f9a825,color:#000,stroke:#f57f17
    classDef todo fill:#eceff1,color:#37474f,stroke:#90a4ae
```

| Step | Plan week | Status |
|---|---|---|
| 1. Network | Week 4 (items 1–4) | ✅ |
| 2. Election in simulator | Week 2 | ✅ |
| 3. Election on real cluster | Week 4 (item 5, partly) | ✅ |
| 4. Log replication + commit + ReadIndex | Week 3 | ✅ |
| 5. Ledger | Week 1 (+ Week 3 item 4) | ✅ |
| 6. Client service + CLI | Week 4 (items 6, 8) + Week 3 item 5 (RETRY) | ✅ |
| 7. Persistence | Week 5 | ✅ |
| 8. Correctness under faults | Week 6 | ✅ |
| 9. Benchmarks + docs | Week 7 | ✅ (recordings and stretch goals left) |

---

## 3. Module status

```mermaid
flowchart LR
    subgraph built["Built and tested"]
        common["common/<br/>config, logger, types"]
        net["net/<br/>event loop, framing,<br/>connections, peer mesh,<br/>fault filter"]
        raft["raft/<br/>RaftCore (election +<br/>replication + commit +<br/>ReadIndex + snapshots),<br/>RaftLog, Progress, Ready"]
        storage["storage/<br/>meta, WAL, snapshots,<br/>atomic files"]
        server["server/node<br/>hosts Raft + ledger + admin"]
        svc["server/client_service<br/>SubmitTx, reads, RETRY"]
        cli["client/ ledger-cli + client_lib<br/>redirect, retry, timeouts"]
        admin["client/admin_main<br/>ledger-admin"]
        crypto["crypto/<br/>Ed25519, SHA-256, CRC32,<br/>key files"]
        ledger["ledger/<br/>transactions, accounts,<br/>state machine, state hash"]
    end
    common --> net --> server
    common --> raft --> server
    common --> crypto --> ledger --> server
    crypto --> storage --> server

    style built fill:#e8f5e9,stroke:#2e7d32
```

| Module | Files | State |
|---|---|---|
| `common/` | `types.h`, `config` (+ genesis), `logger`, `clock.h`, `status.h`, `hex.h` | ✅ |
| `net/` | `event_loop`, `framing`, `connection`, `listener`, `peer_manager`, `fault_filter` | ✅ |
| `raft/` | `raft_core`, `raft_log`, `progress.h`, `read_index`, `ready.h` | ✅ election (with **pre-vote**) + replication + commit + ReadIndex + **snapshots** (`compact()`, chunked InstallSnapshot, restart from a snapshot) |
| `server/` | `node`, `main`, `client_service`, `admin_service` | ✅ runs Raft on durable storage (recovers meta + snapshot + WAL; one fsync per event-loop batch; snapshots every 1000 entries; refuses a different genesis), applies entries to the ledger; **ledger API**: SubmitTx (pre-check → propose → reply on apply, RETRY), GetAccount/GetHistory/GetTx (ReadIndex or stale) · **admin commands** (status, block/unblock, snapshot, propose) in `admin_service`, which gets the status builder and snapshot trigger as callbacks |
| `client/` | `client_lib`, `main` (`ledger-cli`), `admin_main` (`ledger-admin`), `bench_main` (`ledger-bench`), `keystore` | ✅ all CLI commands; leader redirect, retry with the same signed bytes, timeouts · `ledger-bench`: closed-loop multi-client load generator with percentile output and a per-request trace |
| `crypto/` | `hash` (CRC32, SHA-256), `keys` (Ed25519 pairs, key files 0600), `signer` (sign/verify) | ✅ libsodium |
| `ledger/` | `transaction`, `encoding.h`, `account_store`, `state_machine`, `state_hash` | ✅ 7-step validation, nonces, tx_index, history, SHA-256 state hash, snapshot/restore |
| `storage/` | `file_util`, `meta_store`, `wal`, `snapshot_store` | ✅ atomic writes (tmp → fsync → rename → dir fsync); term + vote with CRC; segmented WAL with CRC, torn-tail recovery, truncation, compaction, fsync modes; checksummed snapshots, newest 2 kept |
| `proto/` | `peer`, `client`, `envelope`, `raft`, `ledger` | ✅ |
| `tools/` | `cluster.py`, `make_genesis.py`, `ledger_cli.py`, `faults.py`, `workload.py`, `checker.py`, `chaos.py`, `timeline.py`, `demos/` (3), **`bench.py`** (B1–B6), **`plot.py`** (graphs → `docs/img/`) | ✅ |

---

## 4. How it works today

### 4.1 The cluster

Five `ledger-node` processes on localhost form a **full mesh**. Each pair uses **two TCP connections**, one dialed in each
direction. `ledger-admin` and `tools/cluster.py` talk to each node's client port.

```mermaid
flowchart TB
    subgraph cluster["5-node cluster (localhost)"]
        N1(("Node 1<br/>LEADER<br/>term 1")):::leader
        N2(("Node 2<br/>follower"))
        N3(("Node 3<br/>follower"))
        N4(("Node 4<br/>follower"))
        N5(("Node 5<br/>follower"))
        N1 <--> N2
        N1 <--> N3
        N1 <--> N4
        N1 <--> N5
        N2 <--> N3
        N2 <--> N4
        N2 <--> N5
        N3 <--> N4
        N3 <--> N5
        N4 <--> N5
    end
    T["tools/cluster.py<br/>start / kill / partition / status"] --> A["ledger-admin"]
    A -. "client port 800N" .-> cluster

    classDef leader fill:#2e7d32,color:#fff
```

| Port | Used for |
|---|---|
| `700N` (peer port) | Hello handshake, Ping/Pong health probe, **Raft messages** |
| `800N` (client port) | **Ledger API** (`ledger-cli`): SubmitTx, GetAccount, GetHistory, GetTx · Admin (`ledger-admin`): `status`, `block`, `unblock`, `unblock-all`, `snapshot`, `propose <text>` and `read` (test hooks) |

### 4.2 Inside one node

Everything runs on **one thread**: an epoll event loop. Raft is a **pure state machine** that never touches sockets or
files. The node feeds it inputs and carries out its outputs.

```
┌──────────────────────────── ledger-node (one thread) ───────────────────────────┐
│                                                                                 │
│   EventLoop (epoll + timerfd)                                                   │
│      │                                                                          │
│      ├── every 10ms ──▶ on_tick() ──▶ raft_.tick() ──────────┐                  │
│      │                         └──▶ peers_.tick() (redial)    │                  │
│      │                         └──▶ send Pings (every 50ms)   │                  │
│      │                                                        ▼                  │
│      ├── peer socket ──▶ PeerManager ──▶ Envelope    process_ready() once per    │
│      │                    + FaultFilter    ├─ raft ──▶ raft_.step() ─┐  batch:     │
│      │                                     ├─ ping ──▶ reply Pong    │  1. persist │
│      │                                     └─ pong ──▶ RTT/health    │  2. send  │
│      │                                                               │  3. apply │
│      │                                                               └─▶ (ledger)│
│      └── client socket ─▶ ClientService: submit ─▶ propose() (pending by index)  │
│                           (ledger API)   reads ─▶ read_index() (pending by id)   │
│                          admin: status / block / unblock / propose (test hook)  │
│                                                                                 │
│   RaftCore (pure: no I/O)          On disk (data/node-N/)                       │
│   role, term, votedFor, log,       meta_ (term, vote) · wal_ (log) · snaps_     │
│   commitIndex, Progress per peer   ledger_: StateMachine (snapshot or genesis)  │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 4.3 The Ready loop (the main design idea)

```mermaid
flowchart LR
    I1["tick()"] --> C
    I2["step(msg)"] --> C
    I3["propose(data)"] --> C
    C["RaftCore<br/>(pure logic)"] --> R["Ready<br/>• hard_state (term, vote)<br/>• new log entries<br/>• messages<br/>• committed entries<br/>• reads ready / failed"]
    R --> P["1. Persist<br/>(meta + WAL, one fsync<br/>per batch)"]
    P --> S["2. Send<br/>(PeerManager)"]
    S --> A["3. Apply<br/>(ledger state machine)"]
    A --> RD["4. Answer reads<br/>(state is now ≥ readIndex)"]
```

**Why persist before send:** a vote must be saved *before* the candidate hears about it. Otherwise a crash and restart
could let the node vote twice in one term, and two leaders could be elected.

### 4.4 Raft roles

```mermaid
stateDiagram-v2
    [*] --> Follower: start
    Follower --> Candidate: election timeout<br/>(random 150–300ms)
    Candidate --> Candidate: split vote →<br/>timeout, term+1
    Candidate --> Leader: votes from majority (3 of 5)
    Candidate --> Follower: AppendEntries from<br/>leader of same term
    Leader --> Follower: sees higher term
    Candidate --> Follower: sees higher term
```

### 4.5 An election, message by message

```mermaid
sequenceDiagram
    participant N3 as Node 3
    participant N1 as Node 1
    participant N2 as Node 2
    participant N4 as Node 4
    participant N5 as Node 5
    Note over N3: no heartbeat for 150–300ms<br/>→ candidate, term 1, votes for self
    N3->>N1: RequestVote(term 1, lastLog)
    N3->>N2: RequestVote(term 1, lastLog)
    N3->>N4: RequestVote(term 1, lastLog)
    N3->>N5: RequestVote(term 1, lastLog)
    N1-->>N3: granted
    N2-->>N3: granted
    Note over N3: 3 of 5 votes → LEADER<br/>appends no-op entry
    N3->>N1: AppendEntries (heartbeat)
    N3->>N2: AppendEntries (heartbeat)
    N3->>N4: AppendEntries (heartbeat)
    N3->>N5: AppendEntries (heartbeat)
    Note over N1,N5: every 50ms: heartbeats reset<br/>followers' election timers
```

**A vote is granted only if:** the request's term is current, the voter hasn't voted for anyone else this term, **and** the
candidate's log is at least as up to date as the voter's (last term first, then length).

### 4.6 Replicating one entry

```mermaid
sequenceDiagram
    participant A as ledger-admin
    participant L as Leader
    participant F1 as Follower
    participant F2 as Follower
    participant F3 as Follower
    participant F4 as Follower
    A->>L: propose("payment")
    L->>L: append at index 5 (term 2), persist
    L-->>A: accepted (index 5, term 2)
    L->>F1: AppendEntries(prev 4/term 2, [5], commit 4)
    L->>F2: AppendEntries(prev 4/term 2, [5], commit 4)
    L->>F3: AppendEntries(...)
    L->>F4: AppendEntries(...)
    F1->>F1: prev matches → append, persist
    F1-->>L: success, match 5
    F2-->>L: success, match 5
    Note over L: leader + 2 followers = 3 of 5,<br/>entry is from current term → COMMIT 5, apply
    L->>F1: next AppendEntries / heartbeat carries commit 5
    Note over F1,F4: followers apply up to 5
```

**The rules that make it safe:**
- **Consistency check:** a follower accepts entries only if it has the entry just before them (`prev index + term`).
  By induction, the whole log before that point then matches the leader (**Log Matching**).
- **Conflicts:** an entry with the same index but a different term is an uncommitted leftover from a deposed leader.
  The follower truncates from there and takes the leader's entries.
- **Fast backtracking:** a rejection includes a hint (`conflict_term`, `conflict_index`), so the leader skips a
  whole conflicting term in one round trip instead of going back one entry at a time.
- **Commit rule (Figure 8):** the leader commits index N only if a majority stores it **and** `log[N].term ==
  currentTerm`. An older-term entry on a majority can still be overwritten, so it is committed only indirectly,
  once a current-term entry after it commits. That's why a new leader appends a no-op.
- **Follower commit:** `min(leader_commit, last new entry)`, never past what this message verified.

### 4.7 How a divergent log is repaired

```
Before heal (old leader 1 was cut off and appended entries it could never commit):

  index:      1   2   3   4   5   6
  node 1:    [1] [1] [1] [1] [1]          ← term-1 entries 3-5: uncommitted leftovers
  node 3:    [1] [1] [2] [2] [2] [2]      ← new leader (term 2), 3-6 committed

1. AppendEntries(prev=6/term 2)  → node 1: "I have no index 6"    → reject, conflict_index = 6
2. AppendEntries(prev=5/term 2)  → node 1: "my 5 has term 1"      → reject, conflict_term = 1,
                                                                     conflict_index = 1 (start of its term-1 run)
3. Leader's last term-1 entry is index 2, so the logs must agree up to 2 → resend from 3
4. AppendEntries(prev=2/term 1, [3,4,5,6]) → matches → node 1 truncates its 3-5, appends 3-6 → identical
```

### 4.8 Linearizable reads (ReadIndex)

A leader can't just answer from its own state: it may have been deposed without knowing it, and then its data is stale.

```mermaid
sequenceDiagram
    participant C as client
    participant L as Leader
    participant F1 as Follower
    participant F2 as Follower
    C->>L: read
    Note over L: 1. readIndex = commitIndex (= 62)<br/>(only once an entry of its own term is committed,<br/>otherwise its commitIndex may lag)
    L->>F1: AppendEntries(read_ctx = 7)
    L->>F2: AppendEntries(read_ctx = 7)
    F1-->>L: reply(read_ctx = 7)
    F2-->>L: reply(read_ctx = 7)
    Note over L: 2. leader + 2 = majority answered a message sent<br/>AFTER the read started → no newer leader existed
    Note over L: 3. wait until applied ≥ 62
    L-->>C: answer (state at index ≥ 62)
```

**Why each rule matters (each was tested by breaking it):**

| Rule | Without it |
|---|---|
| Confirm with a majority | A cut-off old leader answers with stale data |
| Count only replies to messages sent *after* the read started (`read_ctx`) | An old reply "confirms" leadership from before a new leader took over |
| New leader waits until its no-op commits | Its commit index may be behind writes the previous leader already committed |

A cut-off leader never gets the majority, so its reads hang. When it later sees a higher term it steps down and fails them, and the client retries on the new leader.

### 4.9 The ledger (what the log entries mean)

Each Raft log entry carries one **signed transaction**. Every node applies the committed entries in order to the same
**deterministic state machine**, built from the same `genesis.json`, so all nodes end up with identical balances.

```mermaid
flowchart LR
    W["ledger-cli<br/>(holds the secret key)"] -- "sign(signing_bytes)" --> T["Transaction<br/>type · chain_id · sender ·<br/>receiver · amount · nonce ·<br/>signature"]
    T -- "proposed as a<br/>log entry" --> R["Raft log<br/>(committed, ordered)"]
    R --> SM["StateMachine.apply()<br/>on every node"]
    SM --> H["SHA-256 state hash<br/>(same on all nodes)"]
```

**What gets signed:** a fixed byte layout, not protobuf bytes (protobuf isn't guaranteed to be byte-identical everywhere):
`"LEDGER_TX_V1" | chain_id | type | sender | receiver | amount | nonce | [public key]`, with length prefixes.
The domain tag, `chain_id` and `nonce` together stop a signature being reused elsewhere, on another ledger, or twice.

**Validation pipeline** (the first failing check decides the result):

```
 1. well-formed?  ──no──▶ MALFORMED            ┐
 2. sender exists? ─no──▶ UNKNOWN_ACCOUNT      │ nothing changes:
 3. signature ok?  ─no──▶ BAD_SIGNATURE        │ junk can't burn someone else's nonce
 4. nonce = next?  ─no──▶ BAD_NONCE            ┘ (this is what stops double spends + replays)
    ── sender proven: nonce is used up from here ──
 5. receiver exists? no─▶ UNKNOWN_RECEIVER     ┐ nonce consumed, no money moves:
 6. enough funds?  ─no──▶ INSUFFICIENT_FUNDS   ┘ this signed transfer can never be replayed
 7. move the money ─────▶ OK
```

**Exactly-once:** a client that retries the same signed bytes gets `BAD_NONCE` if the original already committed, and
the original `OK` stays on record under its `tx_id` (= SHA-256 of signing bytes + signature). A transfer can't apply twice.

**Determinism:** accounts are kept in a `std::map` (sorted), with no clock, randomness or unordered iteration, so the same
entries always produce the same state hash. Total supply never changes (only genesis creates money).

### 4.10 What happens on failures (verified by tests)

```mermaid
flowchart LR
    subgraph A["Leader crash"]
        a1["Leader 1 killed"] --> a2["Followers time out"] --> a3["New leader, term 2"] --> a4["Node 1 restarts<br/>→ follower of new leader"]
    end
    subgraph B["Partition {1,2} | {3,4,5}"]
        b1["Old leader in minority<br/>still thinks it leads (old term)<br/>but can't commit"] 
        b2["Majority elects new leader<br/>(higher term)"]
        b3["Heal → old leader sees<br/>higher term → steps down"]
        b1 --> b3
        b2 --> b3
    end
```

### 4.11 A payment, end to end (`ledger-cli` → cluster)

```mermaid
sequenceDiagram
    participant C as ledger-cli
    participant F as Follower
    participant L as Leader
    C->>F: GetAccount(alice) (linearizable)
    F-->>C: NOT_LEADER, hint = L
    C->>L: GetAccount(alice)
    Note over L: ReadIndex round (majority confirms)
    L-->>C: next_nonce = 7
    Note over C: sign transfer (nonce 7) with alice's key
    C->>L: SubmitTx(signed bytes)
    Note over L: pre-check → propose at index 42<br/>pending[42] = (client, tx_id, term)
    Note over L: majority stored 42 → commit → apply
    L-->>C: OK, index 42 (the transaction's real result)
```

**What the leader does with a SubmitTx** (`server/client_service`):

| Situation | Reply |
|---|---|
| Not the leader | `NOT_LEADER` + hint (the client goes there) |
| Its `tx_id` already has a final result (it took effect before) | that result, at once: no new log entry |
| Pre-check fails (malformed, unknown sender, bad signature, nonce already used) | `REJECTED` + reason; it never enters the log |
| Proposed, then applied at its index **in the same term** | `OK` + the transaction's status (`OK`, `INSUFFICIENT_FUNDS`, ...) |
| Its index applied with a **different** term (overwritten), or the leader stepped down first | `RETRY`: outcome unknown, resend |

**Why resending is always safe (exactly-once).** The client resends the **same signed bytes**, so the `tx_id` is the same.
If the first copy never committed, the resend commits. If it did commit, the resend fails `BAD_NONCE` at apply, but the
ledger's `tx_index` keeps the first copy's result, and that is what the leader reports. Either way money moves once and the
client learns the one real outcome.

**The pre-check skips funds and receiver on purpose.** Those failures must use up the nonce, and only apply can do that.
If the leader rejected "insufficient funds" up front, the signed transfer would stay valid and could succeed when someone
resends it later, after the user was told it failed. A nonce *ahead* of the next one also passes, because earlier
transfers may still be waiting in the log.

**The client** (`client/client_lib`) follows hints, tries the next node when one is down or silent (1.5s per attempt),
waits and resends on `RETRY`, and gives up after `--timeout` (default 10s), printing the `tx_id` so the outcome can be
checked with `ledger-cli tx`. It doesn't follow hints back to a node that was silent during the same call: a follower cut
off with an old leader keeps naming it.

### 4.12 Persistence: surviving crashes

```
data/node-N/
├── meta          term + votedFor + CRC        replaced atomically: write tmp → fsync → rename → fsync dir
├── wal/NNN.log   [len][crc32][type][term][index][data] ...   64 MB segments
├── snap/         snap-<index>-<term>.snap: header + ledger state + SHA-256 (newest 2 kept)
└── genesis_hash  the genesis this log belongs to (the node refuses to start on another)
```

```mermaid
flowchart LR
    B["startup"] --> M["load meta<br/>(term, vote)"] --> S["newest snapshot<br/>with a good checksum<br/>(else the older one)"]
    S --> W["read WAL: stop at the first<br/>torn / bad-CRC / out-of-order<br/>record, cut the file there"]
    W --> R["RaftCore(term, vote,<br/>entries after the snapshot)<br/>ledger = snapshot or genesis"]
    R --> F["follower: the leader's<br/>commit index says how<br/>far to re-apply"]
```

**What must be on disk before a message leaves** (that's why persist comes first in the Ready loop):

| Promise | Stored in | If it were lost in a crash |
|---|---|---|
| "I voted for X in term T" | `meta` | could vote again in T → two leaders in one term |
| "I have entries up to N" (an ack) | WAL | the leader counts us toward a majority for entries we no longer have → a "committed" entry could vanish |

**Group commit:** the event loop runs `process_ready()` once after each batch of events, so every vote, entry and ack
produced by that batch costs **one** fsync, written before any of the replies are sent.

**Torn writes:** a crash can cut the last WAL record anywhere. Recovery keeps exactly the records that were fully
written (tested by cutting a record at every byte). A damaged record in the middle ends the log there, and later
segments are deleted. An entry that doesn't continue the log (index + 1, term not decreasing) is also treated as the end.

**Snapshots + compaction:** the snapshot bytes go to Raft immediately (so lagging followers can be served), but the
file (checksum, write, fsync, rename, dir fsync: ~100 ms at 2 MB) is written on a background thread, the node's only
other thread. Done on the event loop, it stalled heartbeats long enough to trigger elections.

```mermaid
sequenceDiagram
    participant L as Leader
    participant F as Follower (was down)
    Note over L: every 1000 applied entries:<br/>snapshot the ledger, save it (fsync),<br/>drop log entries up to index - 100,<br/>delete WAL segments up to the older snapshot
    F->>L: AppendEntries reply: "my log ends at 14"
    Note over L: entry 15 was compacted away
    L->>F: InstallSnapshot(index 170, chunk 0..1MB)
    F-->>L: bytes_received
    L->>F: ... last chunk, done
    Note over F: save snapshot, reset WAL,<br/>ledger = snapshot,<br/>keep log entries after it only if<br/>our entry at 170 has the same term
    F-->>L: done → match = 170
    L->>F: AppendEntries from 171 on
```

- The leader keeps a **margin** of 100 entries before the snapshot, so a follower that's only a little behind still gets
  plain AppendEntries (cheaper than a whole snapshot).
- The WAL is compacted only up to the **older** of the 2 kept snapshots: if the newest snapshot file is damaged, the node
  falls back to the older one and still has every entry after it.
- `commitIndex` is never stored: a restarted node learns it from the leader, and a snapshot counts as committed.

### 4.13 Proving it: pre-vote, the checker, chaos

**Pre-vote** (Raft thesis §9.6). Without it, a node cut off from the others keeps timing out and starting elections,
each with a higher term. When it reconnects, that term forces the healthy leader to step down: a pointless election.
With pre-vote, a timed-out node first asks "would you vote for me in term T+1?" without changing its own term:

```mermaid
sequenceDiagram
    participant X as Node cut off (term 5)
    participant F as Follower (term 5)
    participant L as Leader (term 5)
    Note over X: election timeout → pre-candidate<br/>(term stays 5, no vote, nothing to fsync)
    X->>F: PreVote(term 6, my last log)
    Note over F: heard from the leader<br/>less than 150 ms ago → no
    F-->>X: refused (term 5)
    X->>L: PreVote(term 6)
    L-->>X: refused (I am the leader)
    Note over X: no majority → stays at term 5,<br/>gets the leader's next heartbeat → follower
```

- A yes needs: the proposed term is newer, the asker's log is up to date, **and** no leader was heard from for a minimum
  election timeout. Answering changes nothing (no term, no vote, no timer reset).
- The step-down-on-higher-term rule must skip pre-vote messages: a pre-vote request and a granted answer carry the
  *proposed* term, not a real one. (Planted bug P2 shows what happens otherwise: 20 simulator tests fail.)
- Measured in the simulator, 100 seeds each: an isolated node returning **deposed the leader 100/100 times without
  pre-vote, 0/100 with it**.

**The checker** (`tools/checker.py`) compares what clients were told with the cluster's final state:

| Client was told | The ledger must show |
|---|---|
| `ok` (applied at index i) | the transfer, exactly once, at index i, with the same accounts and amount |
| `fail` (BAD_NONCE, INSUFFICIENT_FUNDS, never sent...) | nothing |
| `info` (timed out: unknown) | either; the checker reports which |
| (nobody sent it) | nothing |

…plus an **independent Python model** (replay the applied transfers in log order from the genesis balances, refusing
overdrafts: the result must equal the cluster's balances), conservation of money on every node, and no (sender, nonce)
used twice. `test_chaos.py` proves the checker can fail: it is fed doctored histories (an acknowledged transfer that never
happened, a "failed" one that did, a wrong amount, a transfer nobody sent, a wrong genesis) and catches every one.

**Chaos** (`tools/chaos.py`): seeded; every 2–5 s one of kill a node, kill the leader, 2|3 partition, isolate the leader,
restart, heal, never more than 2 of 5 nodes down or cut off. A workload runs throughout with little money and a short
client timeout, so transfers succeed, fail, and (rarely) end unknown. Then heal, restart all, converge, check.

---

## 5. Tests

| Suite | Count | What it proves |
|---|---|---|
| `unit_tests` (network) | 26 | framing, connections, peer mesh, reconnect, fault filter, config |
| `unit_tests` (crypto + ledger) | 44 | CRC32; SHA-256 FIPS vectors; **Ed25519 RFC 8032 vector**, tamper/wrong-key rejection; key files (0600, no overwrite); genesis; signing bytes pinned byte-for-byte; **one test per validation-table row**, double spend, replay keeps original result, determinism, conservation; leader pre-check (rows 1–4 only, nonce ahead passes, funds left to apply); snapshot → restore gives the same hash, nonces and tx_index |
| `unit_tests` (`ClientService`) | 13 | reply only once applied; NOT_LEADER + hint; pre-check rejection never enters the log; **resend of an applied tx returns its original result with no new entry**; resend while pending takes effect once; same-nonce double spend; **RETRY on step-down and on an overwritten entry**; linearizable read waits for ReadIndex, RETRY on step-down; stale reads on followers; GetTx pending → result; history limit |
| `unit_tests` (`RaftCore`) | 39 | votes, step-down, no-op, heartbeats; append/reject/truncate, conflict hints, backtracking, majority commit, **Figure 8**, follower commit bound; ReadIndex: majority ack, stale-reply ctx, new-leader wait, fail on step-down; **pre-vote**: no term/vote change, majority → real election, refused while the leader is alive, granted after silence, stale log refused, higher-term refusal steps down, a leader isn't deposed by a pre-vote |
| `unit_tests` (`RaftSnapshot`) | 9 | compaction margin; snapshot sent in chunks then entries; resume where the follower says; **install drops a log that conflicts at the snapshot index, keeps one that matches** (§7); out-of-place chunk refused; snapshot already covered is just acknowledged; AppendEntries below our snapshot; restart from a snapshot |
| `unit_tests` (storage) | 21 | atomic file writes; meta round trip, damaged meta refuses to load; WAL reopen, replace-from-index, gap rejected, truncate across segments (files really deleted), compaction keeps the active segment, reset, **fsync counts per mode**, **a torn last record at every byte offset recovers exactly the valid prefix**, corrupt middle record ends the log, non-continuing record, garbage length; snapshot files: newest 2 kept, damaged newest falls back |
| `raft_sim_tests` | 20 | election (1000 seeds), crash, partition, loss/dup/reorder, split votes; **replication + commit**, crashed follower catches up, divergent log repaired, **all 5 safety properties under random crashes + partitions + proposals** (300 seeds); **stale leader never serves reads**; reads linearizable under random faults; **ledger on Raft: double spend under failover applies exactly once** (200 seeds); ledger consistent under random faults with real signed transfers (100 seeds); **with snapshots**: a far-behind follower catches up by InstallSnapshot (200 seeds), whole cluster restarts from snapshots (100), all invariants + ledger consistency under random faults while snapshotting (~475 installs); **pre-vote: an isolated node returning deposes the leader 100/100 without it, 0/100 with it** |
| `test_network.py` | 1 script | 5 real processes: mesh, kill/restart, partition/heal |
| `test_election.py` | 1 script | 5 real processes: election, failover, restart without disruption, partition, heal |
| `test_replication.py` | 1 script | 5 real processes: entries applied everywhere (same ledger state hash), follower catch-up, minority leader can't commit or answer reads, heal overwrites its entries |
| `test_client.py` | 1 script | 5 real processes + `ledger-cli`: accounts, funding and transfers via followers; duplicate name; INSUFFICIENT_FUNDS uses the nonce; **double spend sent to two nodes at once → exactly one wins**; resend returns the original result; **leader killed mid-transfer → nothing lost or doubled**; **transfer sent to a partitioned leader → client moves on, applied exactly once**; all hashes equal, supply conserved |
| `test_persistence.py` | 1 script | follower SIGKILLed under load recovers from its WAL; **SIGKILL all 5 → every balance survives, term continues**; a torn WAL tail is cut on restart; a different genesis is refused |
| `test_chaos.py` | 1 script | a seeded chaos run (kills, leader kills, partitions, heals under load) passes the checker; after a full restart from disk it still passes; **the checker catches 6 kinds of doctored history/genesis**; unknown outcomes are resolved from the ledger |
| demos (`tools/demos/`) | 3 scripts | each starts its own cluster and checks every claim it prints (see README) |
| `test_snapshot.py` | 1 script | every node snapshots; **a follower behind the leader's compacted log catches up via InstallSnapshot**; all 5 SIGKILLed boot from snapshot + WAL; **a damaged newest snapshot falls back to the older one** |

```sh
cmake --build build -j && ctest --test-dir build      # 172 unit + sim tests (also pass under ASan/UBSan)
python3 tests/integration/test_network.py
python3 tests/integration/test_election.py
python3 tests/integration/test_replication.py
python3 tests/integration/test_client.py
python3 tests/integration/test_persistence.py
python3 tests/integration/test_snapshot.py           # these 6 also pass with --build-dir build-asan
python3 tests/integration/test_chaos.py              # ~1 min; or tools/chaos.py --duration 300 --seed N
python3 tools/demos/demo_double_spend.py             # also demo_leader_failure.py, demo_partition.py
```

**Safety checks in the simulator** (run continuously, from Figure 3 of the Raft paper):

| Property | Meaning |
|---|---|
| Election Safety | at most one leader per term |
| Leader Append-Only | a leader never overwrites its own entries |
| Log Matching | same index + term ⇒ identical logs up to there |
| Leader Completeness | a new leader has every committed entry |
| State Machine Safety | no two nodes apply different entries at one index |
| Read Linearizability | a served read reflects every write committed before it started |
| Deterministic apply | every node has the same ledger state hash after applying the same index |
| No double spend (in tests) | no (sender, nonce) is applied successfully twice; total supply never changes |

**Proof that the checks work (mutation testing):** each bug below was planted on purpose. The test that caught it is listed.

| Planted bug | Caught by |
|---|---|
| Allow voting twice in a term | sim: Election Safety |
| Skip the up-to-date log check when voting | sim: Leader Completeness |
| Skip the prev-entry consistency check | sim: State Machine Safety |
| Remove the Figure 8 current-term rule | unit: `Figure8OldTermEntryNotCommittedByCounting` (random sim missed it) |
| Follower commits past verified entries | unit: `FollowerCommitsOnlyUpToVerifiedEntries` (random sim missed it) |
| Truncate even when an entry already matches | unit: `StaleShorterAppendDoesNotTruncate` |
| Serve reads without a confirmation round | sim: Read Linearizability + unit tests |
| Don't wait for the new leader's no-op to commit | sim: Read Linearizability + unit test |
| Count replies to messages sent before the read | unit: `ReplyToMessageSentBeforeReadDoesNotConfirmIt` (random sim missed it) |
| Ledger: no nonce check | unit: double spend / replay / row 4 tests · sim: "alice nonce 0 used twice" |
| Ledger: consume nonce before the signature check | unit: `Row3BadSignatureConsumesNoNonce` |
| Ledger: failed transfer doesn't consume its nonce | unit: rows 5–6, consecutive-spend, replay tests |
| Ledger: a retry overwrites the original OK | unit: `ReplayFailsAndKeepsOriginalResult` |
| Ledger: no chain_id check | unit: `Row1Malformed` |
| Client: don't answer a resend of a decided tx from the record | unit: `ResendOfAppliedTxGetsOriginalResultWithoutNewEntry` |
| Client: no RETRY when the leader steps down | unit: `LeadershipLostMeansRetry` |
| Client: report the entry's own result, not the tx_id's record | unit: `ResendWhilePendingTakesEffectOnceBothGetOk` |
| Client: pre-check skips state checks | unit: `PrecheckRejectionNeverEntersTheLog` |
| Pre-check rejects insufficient funds | unit: `PrevalidatePassesNonceAheadAndLeavesFundsToApply`, `FailedTransferReportsItsStatus` |
| Pre-check rejects a nonce ahead of the next one | unit: `PrevalidatePassesNonceAheadAndLeavesFundsToApply` |
| WAL: no CRC check | unit: `CorruptRecordEndsTheLogAndLaterSegmentsGo` |
| WAL: no "continues the log" check | unit: `ARecordThatDoesNotContinueTheLogEndsIt` |
| WAL: truncation forgets later segments but leaves the files | unit: `TruncateThenAppendAcrossSegments` (first **missed**: recovery's continuity check hid it; the test now checks the files) |
| Node never saves term/vote | `test_persistence.py`: term after a full restart stays 1 |
| Snapshot: chunks appended without the offset check | sim: 3 snapshot tests |
| Snapshot: follower claims more than its snapshot on an old AppendEntries | unit: `AppendEntriesBelowOurSnapshotReportsTheSnapshotIndex` (sim: crash) |
| Snapshot: install doesn't advance the commit index | unit: `FollowerInstallsAndDropsAConflictingLog` (sim: crash) |
| Snapshot labelled with the current term instead of its entry's term | sim: ledger consistency with snapshots |
| Snapshot: keep the log after the snapshot without checking the term (§7) | unit: `FollowerInstallsAndDropsAConflictingLog` (**random sim missed it**) |
| Pre-vote granted even while the leader is alive | unit: `PreVoteRefusedWhileTheLeaderIsAlive` · sim: pre-vote isolation test |
| Step down on a pre-vote's (proposed) term | 4 unit + 20 sim tests |
| Pre-candidate bumps its term | unit: 2 pre-vote tests · sim: pre-vote isolation test |
| (checker) acknowledged transfer missing / failed one applied / wrong amount / unsent one applied / wrong genesis | `test_chaos.py` doctored histories |

**Bugs found so far:**

| Bug | How found | Fix |
|---|---|---|
| Restarted node deposed a healthy leader (peers' reconnect backoff meant it heard no heartbeats) | `test_election.py` | Redial a peer as soon as it says Hello (+ unit test) |
| Restarted follower never caught up: it lost acknowledged entries (in-memory storage), but the leader never sent below its old `match` | `test_replication.py` | Leader resets `match` when a rejection is at or below it (+ unit test). The real fix is persistence (step 7) |
| `raft_` initialized from members declared after it (undefined behavior) | Code review | Pass empty state explicitly |
| Test called `tick()` on a "crashed" null PeerManager | Unit test crash | Fixed in the test |
| Client could loop between a cut-off leader and its cut-off follower (the follower keeps hinting the silent leader) | Design review before `test_client.py` step 5 | Don't follow hints to a node that was silent in the same call |
| Test helper read `replies.back()` on an empty vector (UB) when a reply was missing | Mutation testing (the mutant crashed instead of failing) | Helper returns an empty message so the test fails cleanly |
| `cluster.py` thought killed nodes were still running (an unreaped zombie child still answers `kill(pid, 0)`), so a kill-all + start started nothing | `test_persistence.py` step 2 | Reap with `waitpid(WNOHANG)`, treat state `Z` as dead |
| Keeping 2 snapshots was useless if the WAL was compacted to the newest one: the fallback would have no log after it | Design review | Compact the WAL only up to the older kept snapshot (tested by `test_snapshot.py` step 5) |
| Data from an earlier run (another genesis) would be replayed against the new genesis, giving a different ledger without any error | Design review, once the log became durable | `genesis_hash` check at startup; `cluster.py wipe`; tests wipe first |
| **Spurious elections under steady load**: writing a snapshot (2 MB + fsyncs, ~110 ms) on the event loop stopped the leader's heartbeats; followers timed out and elected a new leader at index ~15k | A 40 s no-fault load test counting leadership changes (found while chasing a rare `test_snapshot` failure) | The file is written on a background thread; the WAL is compacted only after it's durable. 0 leadership changes in 2 × 18k transfers after the fix. (`test_snapshot` also picked its "follower" from a stale leader value: fixed.) |
| The first chaos runs had 0 failed and 0 unknown outcomes, so the checker's hardest paths were never exercised | Reading the chaos report | Chaos now uses little money and a 2 s client timeout (hundreds of fails per run); unknowns are rare in practice (the nonce read fails first), so `test_chaos.py` also checks their resolution directly |

---

## 6. Step 9: benchmarks + docs (done 2026-12-01)

```mermaid
flowchart LR
    ledger_bench["ledger-bench (C++)<br/>closed-loop clients,<br/>p50/p95/p99, trace"] --> bench["tools/bench.py<br/>B1–B6, fresh cluster per rep,<br/>3 reps, → results.json"] --> plot["tools/plot.py<br/>medians + min–max<br/>→ docs/img/*.png"] --> docs["docs/benchmarks.md<br/>+ README table"]
```

**Why a C++ load generator:** driving `ledger-cli` would measure `fork+exec` per transfer, not the cluster. `ledger-bench` keeps the nonces
locally, so one measured latency is one commit.

**Results** (one laptop, one shared disk, loopback: compare configs, don't treat as production numbers; medians of 3 repetitions):

| Experiment | Result |
|---|---|
| B1 load | 1 client: p50 5.6 ms, 178 tx/s · 16 clients: p50 11 ms, ~1,000 tx/s (peak run 1,826) · saturates past 16 clients |
| B2 batching | `max_entries_per_append` 64 vs 1: **7.8×** throughput (1,328 vs 171 tx/s) |
| B3 fsync | group commit **4.7×** per-entry fsync (997 vs 213 tx/s); no fsync (unsafe) another 2.9× |
| B4 recovery | 105k-entry log: **7.7 s** WAL replay vs **0.27 s** with snapshots (28×); replay ≈ 73 µs/entry (signature verify per entry) |
| B5 failover | 50 kills: median **310 ms** to first commit, 46/50 under 600 ms, 49/50 under 1 s; 1 slow (5.5 s). RAM-backed control: 36/36 under 461 ms |
| B6 pre-vote | without: 3/3 disruptive elections, 44 terms of inflation · with: 0/3, 0 inflation |

**Findings worth remembering (good interview material):**

- **The slow failovers are a real design limitation, not "laptop stalls" (I first guessed wrong).** A separate sleep(10 ms) probe saw zero pauses during
  multi-second failovers, so the machine was not paused. New node diagnostics (`slow_batch`, `late_tick` log events) showed batches with
  `persist_ms` 700 to 1100 and no new entries: saving the term and vote (write, fsync, rename, fsync dir) blocks the single event-loop thread.
  Nodes then miss heartbeats, candidates collide, each failed round saves a new term and stalls again. Control: with data on RAM (`/dev/shm`)
  there were no slow failovers (36/36 under 461 ms). Cause: fsync latency on one shared, nearly full SSD hitting fsync-on-the-event-loop.
  Fix (not done): move fsync and snapshot serialization off the loop. Details: `docs/benchmarks.md` sections 1 and 9.
- Without the disk the same code does about 2,600 tx/s (1 client, p50 0.31 ms) and 2,000 tx/s (16 clients): most B1 latency is fsync.
- First commit after a leader kill is never < ~300 ms even though a leader exists after ~200 ms: the **client's exponential backoff**
  (20/40/80/160 ms sleeps) is the extra ~100 ms.
- Recovery without snapshots is linear in log length because every entry is re-applied (and re-verified); with snapshots it is bounded by
  snapshot size, which grows because history is kept in the replicated state.
- Median, not mean, for headline numbers: one run hit a multi-second fsync stall and would have wrecked a mean.
- Benchmark harness lesson: polling `status` on the nodes being measured loads them; B5 now reads the election time from the nodes' own logs.

**Docs written:** `docs/design.md` (architecture, Ready loop, validation, exactly-once, reads, persistence, trade-offs, next steps),
`docs/protocol.md` (framing, messages, signing bytes, file formats), `docs/raft-notes.md` (the implementation vs. the paper),
`docs/benchmarks.md`. README: results table, graphs, structure, "What I'd do next".

**Resume bullets with real numbers** (fill-in for plan §11):

```
• Built a crash-fault-tolerant payment ledger from scratch on a 5-node Raft cluster (C++17: leader election with pre-vote,
  log replication, ReadIndex reads, WAL with group commit, snapshots + InstallSnapshot), Ed25519-signed transfers with
  nonce-based exactly-once semantics
• Group commit gave 4.7x throughput over per-entry fsync; batching 64 entries per AppendEntries gave 7.8x over 1;
  recovery of a 105k-entry log takes 0.27 s from a snapshot vs 7.7 s replaying the WAL
• Measured ~1,000 tx/s at p50 11 ms (16 clients, 5 nodes on one laptop); median 310 ms from leader kill to first commit
  over 50 kills (traced the rare multi-second ones to fsync on the event loop with a RAM-backed control); pre-vote removed all disruptive elections when an isolated node rejoined
• Verified safety with a deterministic fault-injection simulator (seeded drops/duplicates/partitions/crashes) and a
  Jepsen-style checker under random kills and partitions: no lost or double-applied transfers
```

## 7. What's left

- ❌ Terminal recordings (asciinema) of the leader-failure and partition demos (needs an interactive terminal).
- ➖ Extra structured-log events and a polished `status --all` (the existing status output works).
- ⏭ Stretch goals: dashboard, leader lease / check-quorum, REST API.
- Move fsync (term/vote save, WAL) and snapshot serialization off the event-loop thread: the one engineering fix the benchmarks pointed to.
- Re-run `tools/bench.py` with one disk per node for tighter p99/max numbers.

**Known gaps in the current code:**
- The repo's `config/genesis.json` has no accounts until `ledger-cli keygen faucet && tools/make_genesis.py` is run (each developer's faucet key is their own). The integration test makes its own in a temp dir.
- Pending submits and reads are kept only in memory on the leader. If the leader crashes, its clients' connections drop and they resend; that's safe (exactly-once), it just costs a round of retries.
- A client that times out reports `UNKNOWN` with the `tx_id`; `ledger-cli tx <id>` tells what happened. There is no automatic follow-up.
- `OVERFLOW` (validation step 6) can't actually happen, because genesis ensures total supply fits in uint64; it's checked anyway.
- An old leader cut off in a minority doesn't step down by itself (harmless: it can't commit or serve reads; check-quorum
  would make it step down and fail its clients faster).
- "Unknown" client outcomes almost never happen in chaos runs: a transfer starts with a linearizable nonce read, and when a
  leader is cut off it's that read that times out (the transfer is then never sent: a definite failure). The checker's
  handling of unknowns is tested directly instead.
- fsync itself can't be verified by `kill -9` tests: the OS page cache survives a killed process. Only a power-loss test
  (or a VM snapshot) would show a missing fsync. The fsync calls are counted in unit tests instead.
- If both kept snapshots of a node are damaged and its WAL has been compacted, it can't rebuild alone: it refuses to start
  ("wipe this node and let it catch up") rather than guess. After a wipe it catches up from the leader via InstallSnapshot.
- A snapshot is still *serialized* on the event loop (a few ms at 2 MB); only the file write is on a thread. The ledger
  keeps every account's full history, so snapshots grow with every transfer (~2 MB after 15k transfers). A bigger
  system would cap or offload history, or snapshot copy-on-write.
- `PeerManagerTest.FormsFullMeshAndDeliversWithSenderIdentity` fails very rarely under `ctest -j`: its `free_port()`
  picks a port, releases it, and binds it later, so a parallel test can take it in between. 200 runs alone all pass.
