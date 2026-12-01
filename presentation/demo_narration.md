# Demo video: narration script

`QuorumPay_demo.mp4` is silent with on-screen captions (2 min 16 s). Talk over it with the lines below,
or play it from the "Live demo" slide (slide 9). Everything in the video is **real output**: a real 5-node cluster
and the three demo scripts in `tools/demos/`, each of which checks its own claims (every one passed).
Waiting time was shortened in the video; the numbers shown are the real measured ones.

| Time | Scene | What to say |
|---|---|---|
| 0:00 | Title | "This is QuorumPay running for real. Nothing is mocked: five node processes on this machine." |
| 0:08 | **1. Using the ledger** | "I start the five nodes with one command. They elect a leader, here node 4. `status` shows every node with the same leader, term and log index." |
| 0:15 | create / fund | "Creating accounts signs a transaction and sends it to the cluster. The reply comes only after the payment is applied: status OK, with the log index." |
| 0:22 | transfer + balance | "Alice sends 30 to Bob. Reading the balances is linearizable, so I always see the latest committed state: 70 and 30." |
| 0:30 | final status | "All five nodes are at index 5 and have the same state hash. That hash is how I check that every replica holds identical balances." |
| 0:36 | **2. Double spend** | "Alice signs two different payments with the same nonce and sends them to two different nodes at the same moment. Exactly one wins; the other is refused with BAD_NONCE." |
| 0:50 | overdraft, replay, forgery | "An overdraft fails, but it still uses its nonce. Resending a signed payment returns the original result, so the money moves once. If an attacker changes the amount on the way, the signature no longer matches." |
| 1:09 | **3. Leader failure** | "Four clients send payments continuously, then I SIGKILL the leader. A new leader is elected in about 300 ms and clients just retry." |
| 1:20 | restart + checker | "The dead node restarts, recovers from its own write-ahead log and catches up. The checker compares every payment the clients were told succeeded with the ledger: 1879 of 1879, exactly once, nothing lost, nothing doubled." |
| 1:38 | **4. Partition** | "I cut the network so the leader is on the small side. It accepts a write but can never commit it, and it refuses reads rather than return stale data. The majority elects a new leader and keeps going." |
| 1:55 | heal + pre-vote | "After healing, the old leader sees the higher term, steps down, and its uncommitted write is replaced. Last, a follower cut off alone comes back without disturbing the leader: that is pre-vote." |
| 2:10 | Closing | "Same state on all five nodes, no money created or destroyed, in every scenario." |

## If someone asks
- **Is this a screen recording?** No: it is rendered from the captured output of real runs (`video_tools/capture.py` runs the
  commands and records each line with its time; `video_tools/render.py` draws the video). Re-run them to get a fresh video.
- **Why is there no sound?** To keep it simple and let you present it live; the table above is the script.
- **Why 300 ms for failover?** A new leader exists after about 200 ms; the first payment commits at about 300 ms because the
  client retries with exponential backoff (see `docs/benchmarks.md`).
