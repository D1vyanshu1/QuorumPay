# Benchmarks

Methodology, results and graphs for the six experiments in `tools/bench.py`. Reproduce with:

```sh
cmake --build build -j
python3 tools/bench.py            # ~25 min; writes results/bench/results.json
python3 tools/plot.py             # writes docs/img/*.png and prints the tables below
python3 tools/bench.py --quick    # 2-minute smoke run (not for numbers)
```

## 1. Methodology

**Read this first: these are single-machine numbers.** All 5 nodes, the load generator and the fault harness run
on one laptop and share one disk. So:

- Use the numbers to compare **configurations against each other**, not as production figures.
- Network latency is loopback (~0.1 ms), so real deployments would pay more per round trip.
- All five nodes fsync to the **same** SSD, which makes fsync cost per node higher than on separate disks.

| | |
|---|---|
| CPU | Intel Core i5-1035G1 (4 cores / 8 threads, 1.0 GHz base), 7.6 GB RAM |
| Disk | NVMe SSD, ext4, shared by all nodes (and ~90% full) |
| OS | Linux 7.0.0 |
| Build | CMake default build of commit `35e1e91` + the changes of this session |
| Cluster | 5 `ledger-node` processes, `tick = 10 ms`, election timeout 150–300 ms, heartbeat 50 ms, `fsync = batch`, `max_entries_per_append = 64`, snapshots every 1000 entries, pre-vote on (unless an experiment varies it) |
| Date | 2026-12-01 |

**Load generator.** `ledger-bench` (C++) runs N client threads in a **closed loop**: each client has its own funded
account, signs a 1-unit transfer to a sink account, sends it, waits for the commit reply, then sends the next. So
concurrency = number of clients, and latency = the full time from "request sent" to "the transfer was
applied on the leader and answered". Each request opens a fresh TCP connection (that is how the client library
works), so the latency includes connection setup and Ed25519 signing (a fraction of a millisecond). I use a C++ generator rather than `ledger-cli` because a process
per transfer would measure `fork+exec`, not the cluster.

**Procedure.**

- Every repetition starts a **fresh cluster** in an empty directory and creates and funds the accounts.
- Each measured run has a 2 s **warm-up** (not counted) followed by 10 s of measurement.
- **3 repetitions** of every configuration (B5: 50 kills). Graphs and tables show the **median**; whiskers
  are min–max across repetitions. I use the median because a single stalled run would otherwise dominate a mean.
- Request errors (timeouts) were zero in all runs except two: 9 in one B2 `max_entries_per_append=8` run and 1
  in the B3 `batch` run that hit a long stall.

### What causes the tail latencies (investigated, not assumed)

Some runs contain pauses of 0.1 to several seconds: the wide whiskers on B1 and B3, and a few slow failovers in B5.
My first guess was "the laptop was busy", but when I tested that, it was wrong, so this is what I actually found:

1. **It is not CPU, memory or scheduling.** A separate process that did nothing but `sleep(10 ms)` in a loop for
   the whole B5 run recorded **zero** pauses longer than 60 ms, while the cluster had multi-second failovers in the same run.
2. **The nodes themselves log the stall.** I added two diagnostic events to `ledger-node` (`slow_batch`, with a
   persist / send / apply / snapshot breakdown, and `late_tick`). In the slow failovers the breakdown shows
   **`persist_ms` of 700 to 1100 ms in batches with no new log entries**, on several nodes at the same moment. That batch
   is the save of the Raft term and vote: write a temp file, fsync it, rename it, fsync the directory.
3. **The node saves its term and vote synchronously on its single event-loop thread.** For that second or so the node sends no
   heartbeats and answers no votes. Elections then collide (nodes keep becoming candidates together), and each failed
   round makes every node save a new term and stall again, so a failover can take several seconds.
4. **Control experiment: take the disk out.** With the data directories on RAM (`/dev/shm`, where fsync costs nothing)
   every failover finished quickly: 30 of 30 under 500 ms in a first check, and 36 of 36 under 461 ms (median 311 ms) in the
   full run (section 9). On the real disk 49 of 50 kills finished in under 1 s and one took 5.5 s.

So the cause is **fsync latency on a single, shared, nearly full SSD, hitting a design that fsyncs on the event-loop thread**. Five
nodes fsync to the same ext4 journal, and an fsync occasionally waits about a second for it. It is a real limitation of the
design (and of this test setup), not a Raft bug and not a one-off laptop hiccup. It would be much smaller with one disk per
node, and removing it entirely would need the fsync moved off the event loop (listed under "What I would do next").

The raw disk is fine in isolation: a stand-alone 4 KB write + fsync loop on the same disk, with five writers in parallel, had a
worst case of 17 ms. The stalls only appear under the cluster's mix of WAL, metadata, snapshot and rename/directory fsyncs.

## 2. B1: commit latency vs. load

Clients 1, 4, 16, 64. ![B1](img/b1_latency_throughput.png)

| clients | tx/s (median) | tx/s range | p50 ms | p95 ms | p99 ms |
|---|---|---|---|---|---|
| 1 | 178 | 76–178 | 5.6 | 7.4 | 8.9 |
| 4 | 348 | 270–378 | 10.9 | 17.2 | 21.7 |
| 16 | 979 | 503–1344 | 11.0 | 30.9 | 143.7 |
| 64 | 950 | 823–1826 | 27.6 | 247.6 | 817.6 |

**Reading it.**

- **1 client: 5.6 ms per commit, 178 tx/s.** That is one round trip plus the leader's fsync and the followers'
  fsyncs, on the critical path of every single transfer.
- **Throughput grows with concurrency because of group commit**: concurrent transfers share one fsync and one
  `AppendEntries`. Going from 1 to 16 clients multiplies throughput ~5.5× while median latency only doubles.
- **Saturation around 1,000–1,500 tx/s.** Past 16 clients, more clients only add queueing: at 64 clients the p50
  is 2.5× higher and the median throughput is no better. The limit is the single event-loop thread per node
  (signature verification at apply, fsync and serialization all share one core) plus the shared disk. With the disk
  taken out (section 9) the same code reaches about 2,600 tx/s with 1 client and 2,000 tx/s with 16, so about half of
  the gap is the cost of fsync on this disk.
- Peak throughput I saw in any run: 1,826 tx/s (64 clients, one repetition).

## 3. B2: batching (`max_entries_per_append`)

16 clients. ![B2](img/b2_batching.png)

| max_entries_per_append | tx/s (median) | tx/s per repetition | p50 ms | p99 ms |
|---|---|---|---|---|
| 1 | 171 | 171 / 171 / 169 | 95.1 | 135.0 |
| 8 | 469 | 354 / 469 / 862 | 13.6 | 311.6 |
| 64 | 1328 | 1331 / 1307 / 1328 | 11.1 | 46.0 |
| 256 | 943 | 1311 / 943 / 936 | 11.1 | 142.8 |

- With **1 entry per message**, the leader needs one `AppendEntries` round trip *and* one fsync per transfer, so 16
  clients are served one by one: ~170 tx/s, p50 = 16 clients ÷ 170 tx/s ≈ 95 ms.
- Batching of 8 helps a lot (2.7×, but unstable in my runs); **64 is the sweet spot**: ~7.8× the throughput of 1.
- **256 gives nothing more**: with 16 clients there are never more than 16 entries waiting, so the limit is
  never reached. (The lower median there is run-to-run noise: one repetition matched the 64 result at 1311 tx/s.)

## 4. B3: durability cost (`fsync`)

16 clients. ![B3](img/b3_durability.png)

| fsync policy | tx/s (median) | tx/s per repetition | p50 ms | p99 ms |
|---|---|---|---|---|
| `entry`: fsync after every record | 213 | 180 / 225 / 213 | 74.8 | 88.8 |
| `batch`: one fsync per Ready (group commit, **default**) | 997 | 997 / 120 / 1347 | 11.2 | 135.5 |
| `none`: never (**unsafe**) | 2885 | 2641 / 3240 / 2885 | 3.9 | 46.8 |

- **Group commit is worth 4.7×** over fsync-per-entry (997 vs 213 tx/s; 6.3× if you compare the best `batch` run
  to `entry`), at the same durability guarantee: nothing is acknowledged before it is on disk.
  One fsync costs roughly 4–5 ms here (213 tx/s ≈ 4.7 ms per entry), and group commit pays it once per batch.
- **Even with group commit, fsync is still the dominant cost**: turning it off entirely (not safe, a power
  loss could lose acknowledged transfers) gives another 2.9×. That gap is the price of durability on this disk.
- The `batch` repetition at 120 tx/s hit a multi-second fsync stall (section 1); its median is not
  affected, but its min–max whisker is huge.

## 5. B4: recovery time

One follower is killed (`SIGKILL`) and restarted on a cluster holding a log of N entries; the time is measured
from starting the process until its applied index equals the leader's (3 repetitions per size, restarting the
same node). Two configurations: **no snapshots** (the node replays its whole WAL) and **snapshots every 1000
entries** (the node loads the newest snapshot, then only the tail). The log is grown in 5-second bursts, so the sizes
overshoot the 10k/50k/100k targets; the real sizes are shown. `fsync = none` was used only to fill the log
faster; it does not affect recovery. ![B4](img/b4_recovery.png)

| log entries | no snapshots (s) | with snapshots (s) | speed-up |
|---|---|---|---|
| ~21,000 | 1.60 | 0.06 | 27× |
| ~63,000 | 4.61 | 0.22 | 21× |
| ~105,000 | 7.69 | 0.27 | 28× |

- Without snapshots recovery is **linear in the log length**: ≈ 73 µs per entry, which is the cost of re-applying
  each transfer (including an Ed25519 signature verification per entry). The three repetitions per size agree
  within 5%, so this one is not noisy.
- With snapshots recovery is **dominated by loading the snapshot**, not by the log length. It still grows slowly
  (0.06 → 0.27 s) because the ledger keeps every account's history and the benchmark's 32 accounts accumulate it,
  so the snapshot gets larger with every transfer.

## 6. B5: failover time

50 leader kills (`SIGKILL`), one at a time, under a steady single-client load of ~180 tx/s. After each kill the
node is restarted and the cluster is allowed to converge before the next one. Two times are measured from the
kill: **new leader elected** (polling `status` on the survivors) and **first commit** (the first transfer the
client sees acknowledged after the kill). ![B5](img/b5_failover.png)

| | median ms | fastest ms | slowest of the 49 normal ones ms | the 1 slow one ms |
|---|---|---|---|---|
| new leader elected | 196 | 145 | 425 | 5,278 |
| first commit | 310 | 159 | 650 | 5,471 |

(This is the second, cleaner run of B5. The first run polled `status` on the survivors while they were electing, which loads
the very nodes being measured; the final harness takes the election time from the nodes' own `raft_state` log events instead, and the
client trace gives the first commit. The first run had 4 slow failovers and the same median, 309 ms.)

- **46 of 50 kills recovered in under 600 ms, median 310 ms, and 49 of 50 in under 1 s.** That matches the design: an election timeout of
  150–300 ms means a new leader about 200 ms after the kill (median 196 ms). The *first commit* is later, and
  never before ~300 ms, because of the **client**: `ClusterClient` retries with exponential backoff (sleeps of
  20, 40, 80, 160, then 200 ms), so its attempts land at ~20, 60, 140 and 300 ms after the failure. A leader
  elected at 200 ms is first used by the attempt at ~300 ms. So roughly 100 ms of the commit time is client
  backoff, not Raft; the cluster itself is available as soon as the new leader exists.
- **1 of 50 took 5.5 s** (4 of 50 in the first run, 2.7 to 8.3 s). Each of these is a failed-election storm caused by the node
  event loops blocking in fsync for about a second (section 1, items 2 and 3). I report them rather than drop them. With the data on
  RAM there were none (section 9), so this is a property of fsync-on-the-event-loop on a shared disk, not of the Raft protocol.
- Recovery needs no operator action: every kill was followed by a new leader and by the old leader catching up
  after its restart.

## 7. B6: pre-vote

A follower is isolated (all its peer traffic blocked) for 10 s, then healed; 3 repetitions each with
`pre_vote` on and off. ![B6](img/b6_prevote.png)

| pre-vote | term the isolated node reached | cluster term before → after | disruptive elections |
|---|---|---|---|
| off | 44 | 1 → 46 | **3 of 3** |
| on | 1 | 1 → 1 | **0 of 3** |

- **Without pre-vote** the isolated node times out every ~220 ms and increments its term each time (44 terms in
  10 s). When it reconnects, its much larger term forces the healthy leader to step down: a needless election
  and a leadership change (3 of 3 repetitions), during which no write can commit.
- **With pre-vote** the isolated node never leaves term 1, because its pre-vote requests are never granted while the
  others still hear the leader. After healing, it rejoins as a follower and nothing changes: same leader, same term.

## 8. Summary (numbers I can defend)

| Claim | Measured |
|---|---|
| Commit latency at low load | p50 5.6 ms (1 client) |
| Throughput at saturation | ~1,000 tx/s median (16 clients), up to 1,800 tx/s in one run |
| Latency under concurrency | p50 ≈ 11 ms with 16 clients |
| Group commit | 4.7× throughput vs. fsync per entry |
| Batching (`max_entries_per_append` 64 vs 1) | 7.8× throughput |
| Cost of durability | `fsync=none` is 2.9× faster than group commit: this is what durability costs on this disk |
| Recovery from a 105k-entry log | 7.7 s replaying the WAL vs 0.27 s from a snapshot (28×) |
| Failover | median 310 ms to first commit; 46 of 50 under 600 ms, 49 of 50 under 1 s; the slow ones are fsync stalls on the event loop (RAM-backed control: 36 of 36 under 461 ms) |
| Pre-vote | 0 of 3 disruptive elections vs 3 of 3 without; 44 vs 0 term inflation |

## 9. Control experiment: the same code with the disk taken out

To check the explanation in section 1, I repeated B5 (50 kills) and B1 (3 repetitions) with the nodes' data directories on
`/dev/shm` (RAM). fsync then costs nothing, so the numbers show what the software alone does. This is **not** a durable
configuration; it is only a control.

| | real disk | RAM-backed |
|---|---|---|
| B5: kill to first commit, median | 310 ms | 311 ms |
| B5: slowest failover | 5,471 ms (and 3 between 600 and 650 ms) | 461 ms (36 kills measured) |
| B1: 1 client, tx/s and p50 | 178 tx/s, 5.6 ms | 2,596 tx/s, 0.31 ms |
| B1: 4 clients | 348 tx/s, p50 10.9 ms | 2,473 tx/s, p50 1.05 ms |
| B1: 16 clients | 979 tx/s, p50 11.0 ms, p99 144 ms | 2,075 tx/s, p50 4.5 ms, p99 98 ms |
| B1: 64 clients | 950 tx/s, p50 27.6 ms, p99 818 ms | 1,650 tx/s, p50 19.5 ms, p99 267 ms |

(14 of the 50 RAM-backed kills were not measured because the harness reads only the last 400 log lines of each node and the extra
diagnostic events pushed the election line out of that window; the 36 that were measured all finished under 461 ms.)

- **The multi-second failovers disappear**, and the median stays the same: the protocol itself fails over in about 310 ms, and the
  rare long ones are storage latency.
- **Most of the latency in B1 is fsync.** One commit costs about 0.3 ms of software plus about 5 ms of fsync on this disk, which is why a
  single client does 178 tx/s here and 2,600 tx/s without the disk.
- **A tail remains at high concurrency even in RAM** (p99 98 to 267 ms at 16 to 64 clients). The diagnostic log shows part of
  it: a snapshot is serialized on the event loop and took up to 337 ms in one slow batch (`snapshot_ms`). The node stops serving
  heartbeats while it does that, so this is a second real limitation (the file write is already on a thread, the serialization is not).

## 10. Limitations of these measurements

- One machine, one disk, loopback network (see §1), so only relative comparisons are meaningful.
- 3 repetitions per configuration is the plan's minimum, not a statistically strong sample; the min–max
  whiskers are there so the spread is visible.
- fsync stalls on the shared disk inflate p99 and max (§1, §9); I did not filter them out. A machine with one disk per node would show
  less of this, and I did not test one.
- The benchmark client opens a new connection for every request and uses one request in flight per client.
  A pipelining client would reach a higher throughput.
- The ledger keeps full per-account history in the replicated state, which makes snapshots grow with the number
  of transfers (visible in B4).
- Transfers are all to one sink account from N sender accounts, so there is no state contention, which is the
  best case for this workload.
