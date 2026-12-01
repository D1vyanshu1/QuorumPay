# Raft notes

How this implementation maps to the Raft paper, with the places where the details matter. Section numbers refer
to Ongaro & Ousterhout, *In Search of an Understandable Consensus Algorithm* (the paper), and to Ongaro's thesis
for pre-vote and ReadIndex. Code: `src/raft/raft_core.cpp`, `raft_log.cpp`, `progress.cpp`, `read_index.cpp`.

## 1. Roles and timers

`Role = Follower | PreCandidate | Candidate | Leader`. Time only advances through `tick()` (the node calls it
every 10 ms), so everything is measured in ticks:

| Timer | Default | Meaning |
|---|---|---|
| election timeout | 15–30 ticks (150–300 ms), re-randomized on every reset | follower/candidate starts an election if it hears nothing for this long |
| heartbeat | 5 ticks (50 ms) | the leader sends `AppendEntries` (possibly empty) to every follower |

Randomized timeouts make split votes rare: usually one node times out first and wins before the others wake up.
The RNG is seeded from `RaftConfig::seed`, so simulations replay exactly.

## 2. Leader election (§5.2, §5.4.1)

1. Election timeout → become candidate: `term++`, vote for self, persist, send `RequestVote{last_log_index, last_log_term}`.
2. A node votes for at most one candidate per term (`votedFor` is persisted **before** the reply leaves).
3. It grants only if the candidate's log is **at least as up to date**: higher last term wins; equal last terms →
   longer log wins (`RaftLog::is_up_to_date`). This is what guarantees a leader has every committed entry
   (leader completeness).
4. A majority of votes (counted in a `std::set`, so a duplicated vote counts once) → leader.
5. Any message with a higher term makes a node step down to follower at that term, whatever its role.

### The no-op on election (§5.4.2, §8)
A new leader immediately appends an `ENTRY_NOOP` of its own term. Raft only lets a leader commit an entry by
counting replicas **for an entry of its own term**; entries from earlier terms get committed indirectly when a
later entry is. Without the no-op, a quiet new leader could leave previous-term entries uncommitted forever, and
it could not answer ReadIndex reads either (see §5).

### Pre-vote (thesis §9.6)
Problem: a node cut off from the cluster keeps timing out and incrementing its term. When it reconnects, its huge
term forces the healthy leader to step down and triggers a needless election.

With pre-vote, a timed-out follower first becomes a **PreCandidate**. It asks "would you vote for me in term T+1?"
without changing its own term or vote. A node says yes only if all of these hold:

- T+1 is newer than its own term,
- the candidate's log is up to date,
- it has **not heard from a leader for a full minimum election timeout**.

The last condition is the point: while a leader is alive and reaching a node, that node refuses, so a rejoining
isolated node never gets a majority of yes answers and never raises its term. Answering a pre-vote changes no
state (no term, no vote, no timer reset). Measured effect: benchmark **B6** in [`benchmarks.md`](benchmarks.md).

## 3. Log replication (§5.3)

- The leader keeps a `Progress{match, next, in_flight}` per follower. `next` starts optimistically at
  `last_index + 1`.
- `AppendEntries{prev_log_index, prev_log_term, entries, leader_commit}`. A follower accepts only if its log has
  an entry at `prev_log_index` with term `prev_log_term` (**log matching**). Otherwise it rejects.
- **Fast backtracking.** A rejection carries `conflict_index` (and `conflict_term`), the first index of the
  follower's conflicting term, so the leader skips a whole term per round trip instead of decrementing `next` one
  entry at a time.
- **Conflicts.** If an existing entry has the same index but a different term from the new one, the follower
  deletes it and everything after it (these are always uncommitted entries from a deposed leader; committed
  entries can never conflict) and appends the leader's.
- **Batching.** At most `max_entries_per_append` (default 64) entries per message, and no new `AppendEntries` to a
  follower while one batch is still in flight (the heartbeat forces one). Benchmark **B2** measures the effect.

### Commit rule (§5.3, §5.4.2)
The leader advances `commit_index` to the highest `N` such that a majority has `match ≥ N` **and**
`log[N].term == currentTerm`. Followers learn the commit index from `leader_commit` in the next message and
apply entries up to it, in order.

## 4. Persistence rules (Figure 2: "persistent state")

`currentTerm`, `votedFor` and the log must be on disk **before** any message that depends on them is sent. The
core enforces this structurally: it never sends directly, it returns a `Ready` containing the hard state, the
entries to store and the messages, and the node does persist → fsync → send, in that order (see
[`design.md`](design.md) §3). One fsync covers every entry in the batch (group commit, benchmark **B3**).

`commitIndex` is **not** persisted. A restarted node starts as a follower, and relearns the commit index from the
leader.

## 5. Linearizable reads: ReadIndex (thesis §6.4)

A read does not go through the log. Instead the leader:

1. Records its current `commit_index` as the **read index**.
2. Confirms it is still leader: it stamps a `read_ctx` on the next `AppendEntries` round, and a reply in the same
   term from a majority proves no other leader existed when the read was registered.
3. Waits until its state machine has applied up to the read index, then answers from local state.

Details that matter:

- **Not before the leader has committed an entry of its own term.** Until then its commit index may lag the
  previous leader's, so a read index taken from it could miss committed writes. Early reads wait in
  `reads_waiting_` until the no-op commits.
- **A deposed leader never answers.** If the majority is unreachable the confirmation never arrives. If the node
  steps down, its pending reads are failed (`reads_failed`) and the client is redirected.
- Reads that arrive together share one confirmation round.

## 6. Snapshots and compaction (§7)

- The host snapshots the state machine at an applied index and calls `compact(index, data)`. `RaftLog` drops the
  entries up to `index - compaction_margin` (100) and remembers only the term of the last dropped entry, which
  is enough for the matching check of the next entry.
- If a follower needs an entry the leader no longer has (`next ≤ snapshot_index`), the leader sends
  `InstallSnapshot` in 1 MB chunks. The follower replies with `bytes_received`, so the leader continues where it
  stopped, or restarts at 0 if the follower lost track. A follower whose log already covers `last_index` answers
  `done` without installing.
- Installing a snapshot makes its index count as committed **and** applied, and replaces the follower's log and
  state machine.

## 7. Client interaction (§8)

Raft alone does not give exactly-once semantics, because a client can retry after a lost reply. The ledger layer
adds it with nonces and a `tx_id` index (see [`design.md`](design.md) §6). Two details come from Raft itself:

- A proposal is tracked as `(index, term)`. If the entry committed at `index` has a **different term**, the
  proposal was overwritten by another leader and must be retried: the client gets `RESP_RETRY`.
- A leader that loses leadership answers its in-flight proposals with `RESP_RETRY`: the entry may or may not
  survive, and the resend resolves it.

## 8. What is not implemented

| Feature | Consequence |
|---|---|
| Check-quorum / leader lease | A leader cut off from the majority does not step down on its own (it cannot commit or serve reads, so safety holds; it only stays a stale leader until it sees a higher term) |
| Membership changes (joint consensus) | The 5-node cluster is fixed |
| Persisted commit index | A restart replays everything after the snapshot before the node is "caught up" (measured in B4) |
| Log entry pipelining | One `AppendEntries` batch in flight per follower |

## 9. How the implementation is tested

The deterministic simulator (`tests/sim/`) runs five `RaftCore`s on a virtual clock and a fake network with
seeded message drops, delays, duplication, partitions and crash/restart. It checks, after every step:

| Invariant | Paper |
|---|---|
| at most one leader per term | Election Safety |
| a leader never overwrites or deletes its own entries | Leader Append-Only |
| same index + term ⇒ same entry, and same prefix | Log Matching |
| a committed entry is in every later leader's log | Leader Completeness |
| no node applies a different entry at the same index | State Machine Safety |

and on top of them: reads are linearizable, an isolated node with pre-vote does not disturb the leader, a
double spend under failover applies exactly once, and the ledger state hashes agree after random faults,
including with snapshots and whole-cluster restarts.
