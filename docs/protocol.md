# Protocol and file formats

Everything on the wire is protobuf inside a length-prefixed frame. The `.proto` files in `proto/` are the
source of truth; this page explains how the pieces fit together.

## 1. Framing

TCP is a byte stream with no message boundaries, so every message is sent as one frame:

```
[ u32 payload length, big-endian ][ payload = one serialized Envelope ]
```

- Maximum payload: 16 MB (`kMaxFrameSize`). A larger length header is a protocol error and the connection is
  closed.
- The decoder never consumes a partial frame (`kNeedMore`), so a `read()` that returns half a message, or three
  and a half, is handled by waiting for more bytes.

## 2. Envelope

Every frame holds exactly one `Envelope` with a `oneof msg`, so one parser serves both ports.

| Port | Messages |
|---|---|
| Peer port (`700N`) | `Hello`, `Ping`, `Pong`, `RaftMessage` |
| Client port (`800N`) | ledger API: `SubmitTx`, `GetAccount`, `GetHistory`, `GetTx` and their `*Resp`; admin: `GetStatus`, `BlockPeer`, `UnblockPeer`, `UnblockAll`, `TakeSnapshot`, `ProposeReq`, `ReadReq` and replies |

Field numbers of removed fields are `reserved` and never reused.

## 3. Peer connections

1. The side that dials sends `Hello{node_id, cluster_id}` as its first frame.
2. The acceptor closes the connection if `cluster_id` differs or `node_id` is not in its config.
3. Each pair of nodes keeps **two** connections, one dialed in each direction. A node sends its requests on
   the connection it dialed, and replies go back on the connection the request arrived on, so there is never a
   "who connects first" race and each side only ever redials its own outbound connections.
4. `Ping{seq, sent_us}` every 50 ms; the receiver echoes it as `Pong` unchanged, so the sender computes the RTT
   with its own monotonic clock only. A recent Pong means "reachable" in `status`.
5. Lost connections are redialed with exponential backoff plus jitter. Undeliverable messages are dropped.

## 4. Raft messages

Every `RaftMessage{from, to, term, body}` carries the sender's term. A node that sees a higher term steps down
to follower at that term.

| Body | Fields | Notes |
|---|---|---|
| `RequestVote` | `last_log_index`, `last_log_term`, `pre_vote` | granted only if the candidate's log is at least as up to date: compare last term, then last index |
| `RequestVoteResp` | `granted`, `pre_vote` | |
| `AppendEntries` | `prev_log_index`, `prev_log_term`, `entries[]`, `leader_commit`, `read_ctx` | no entries = heartbeat; `read_ctx` carries the ReadIndex round |
| `AppendEntriesResp` | `success`, `match_index`, `conflict_index`, `conflict_term`, `read_ctx` | conflict fields let the leader skip a whole conflicting term in one round trip |
| `InstallSnapshot` | `last_index`, `last_term`, `offset`, `data`, `done` | 1 MB chunks |
| `InstallSnapshotResp` | `last_index`, `bytes_received`, `done` | tells the leader where to continue |

`LogEntry{term, index, type, data}`; `type` is `ENTRY_NOOP` (appended by a new leader) or `ENTRY_NORMAL`
(`data` = a serialized `Transaction`).

## 5. Ledger API (client port)

Every reply carries a `RespCode`:

| Code | Meaning | Client action |
|---|---|---|
| `RESP_OK` | handled; read the other fields | done |
| `RESP_NOT_LEADER` | only the leader serves this; `leader_hint` (0 = unknown) | go to the hint, or wait and try the next node |
| `RESP_RETRY` | leadership changed before the outcome was known | resend the **same bytes** |
| `RESP_REJECTED` | the leader's pre-check refused the transaction (`tx_status` says why); it never entered the log | do not retry |

`SubmitTx` is answered when the transaction is **applied**, not when it is appended, so the reply carries its
real result (`log_index`, `tx_status`). Resending identical signed bytes is always safe (see
[`design.md`](design.md) §6).

`GetAccount` / `GetHistory` / `GetTx` are linearizable (leader, ReadIndex) unless `stale = true`, in which case
any node answers from local state and reports its `applied_index`.

`ledger-cli` exit codes: `0` ok, `1` error (a timeout means the outcome is **UNKNOWN**: look it up with
`tx <tx_id>`), `2` usage, `4` the transaction failed or the account does not exist.

## 6. Transaction encoding

The protobuf `Transaction` is only the transport. **Signatures cover this fixed encoding** (all integers
big-endian, strings length-prefixed with a `u32` so concatenations cannot be re-split):

```
signing_bytes = domain_prefix
              || str(chain_id) || u8(type) || str(sender) || str(receiver)
              || u64(amount) || u64(nonce)
              || public_key                      (CREATE_ACCOUNT only, 32 bytes)

signature = Ed25519(secret_key, signing_bytes)   (64 bytes)
tx_id     = SHA-256(signing_bytes || signature)
```

Why not sign the protobuf bytes: protobuf serialization is not guaranteed to be byte-identical across library
versions or languages, and a verifier must rebuild exactly what the signer signed.

`TxStatus` values are `OK`, `MALFORMED`, `UNKNOWN_ACCOUNT`, `DUPLICATE_ACCOUNT`, `BAD_SIGNATURE`,
`BAD_NONCE`, `UNKNOWN_RECEIVER`, `INSUFFICIENT_FUNDS`, `OVERFLOW` (`src/common/status.h`).

## 7. Admin commands (client port, for the test harness)

| Command | Effect |
|---|---|
| `status` | role, term, leader, log/commit/applied index, state hash, total supply, per-peer link state |
| `block N` / `unblock N` / `unblock-all` | `FaultFilter` drops (or restores) all traffic to/from peer N |
| `snapshot` | snapshot the ledger now and compact the log |
| `propose <text>` | append opaque bytes to the log (applies as `MALFORMED`); answered when appended |
| `read` | linearizable ReadIndex read; a leader cut off from the majority never answers |

These are unauthenticated test hooks (see the limitations in [`design.md`](design.md)).

## 8. On-disk formats

### `meta` (term + vote)
`currentTerm`, `votedFor`, CRC32. Written to a temp file, fsynced, renamed over `meta`, then the directory is
fsynced, so a crash leaves either the old or the new content, never a mix.

### WAL segment (`wal/NNN.log`, 64 MB)
```
record = u32be length | u32be crc32(body) | body
body   = u8 entry_type | u64be term | u64be index | data
```
Recovery reads segments in order and stops at the first record that is cut short, fails its CRC, or does not
continue the log (index + 1, term not decreasing). The file is cut there and later segments are deleted.
`fsync` modes: `entry` (after every record), `batch` (once per Ready: group commit, the default), `none`
(unsafe, benchmarks only).

### Snapshot (`snap/snap-<index>-<term>.snap`)
```
"QPSNAP01" | u64be index | u64be term | u64be data_length | data | SHA-256(everything before it)
```
`data` is a protobuf `LedgerSnapshot{chain_id, last_applied, accounts[] sorted by name, tx_index[] sorted by tx_id}`.
The checksum is verified on load; a damaged snapshot is skipped in favor of the previous one. The newest two are
kept.

### Genesis (`config/genesis.json`)
`chain_id` plus the initial accounts (name, **public** key, balance). Its hash is stored in `genesis_hash` on
first start and checked on every start, so a node cannot join a cluster with different initial balances.

### Cluster config (`config/cluster.json`)
Node ids, hosts and ports, and the `raft` section: `tick_ms`, `election_ticks_min/max`, `heartbeat_ticks`,
`max_entries_per_append`, `snapshot_every` (0 = never), `fsync` (`entry|batch|none`), `pre_vote`.
