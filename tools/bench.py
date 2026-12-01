#!/usr/bin/env python3
"""Latency, throughput and recovery-time experiments (plan section 10).

    tools/bench.py                         # all experiments, 3 repetitions each
    tools/bench.py --only B1,B3 --reps 3   # a subset
    tools/bench.py --quick                 # tiny smoke run (seconds, not minutes)

Experiments (each starts a FRESH 5-node cluster per repetition, in its own
directory under results/bench/, so runs never inherit each other's logs):

  B1  commit latency vs load       concurrent clients 1, 4, 16, 64
  B2  batching                     max_entries_per_append 1, 8, 64, 256
  B3  durability cost              fsync = entry | batch | none
  B4  recovery time                a restarted node catches up; log of 10k / 50k / 100k
                                   entries, with vs without snapshots
  B5  failover time                50 leader kills: kill -> new leader -> first commit
  B6  pre-vote effect              an isolated node rejoins, with vs without pre-vote

Load comes from `ledger-bench` (C++), not from spawning ledger-cli per
transfer: a client that starts a process per request would measure fork+exec,
not the cluster. Each client thread owns one funded account and sends
1-unit transfers to a sink account, one at a time (closed loop).

Results go to results/bench/results.json (written after every experiment);
tools/plot.py turns them into graphs in docs/img/.
"""

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cluster import REPO, Cluster  # noqa: E402
from ledger_cli import Cli, make_genesis  # noqa: E402

OUT_DIR = os.path.join(REPO, "results", "bench")
# Where the nodes keep their data. Default: next to the results (the real disk).
# BENCH_DATA_ROOT=/dev/shm puts it in RAM, where fsync costs nothing: used only to
# tell "slow because of the disk" from "slow because of the software".
DATA_ROOT = os.environ.get("BENCH_DATA_ROOT")
ACCOUNTS = 64          # funded sender accounts (enough for the largest client count)
FUND = 10**9


class Env:
    """A fresh cluster with `raft` config overrides, funded bench accounts, and a
    helper to run ledger-bench against it."""

    def __init__(self, name, build_dir="build", **raft):
        self.dir = os.path.join(OUT_DIR, name)
        shutil.rmtree(self.dir, ignore_errors=True)
        os.makedirs(self.dir)
        self.build_dir = build_dir
        with open(os.path.join(REPO, "config", "cluster.json")) as f:
            cfg = json.load(f)
        self.data_root = os.path.join(DATA_ROOT, "quorumpay-" + name, "data") if DATA_ROOT \
            else os.path.join(self.dir, "data")
        for n in cfg["nodes"]:
            n["data_dir"] = os.path.join(self.data_root, f"node-{n['id']}")
        cfg["raft"].update(raft)
        self.config_path = os.path.join(self.dir, "cluster.json")
        with open(self.config_path, "w") as f:
            json.dump(cfg, f, indent=2)
        self.keys, self.genesis = make_genesis(self.dir, build_dir, supply=10**13)
        self.cluster = Cluster(self.config_path, build_dir, self.genesis)
        self.cli = Cli(build_dir, self.keys, self.genesis)

    def start(self, accounts=ACCOUNTS):
        self.cluster.start()
        self.cluster.wait_leader(20)
        self.setup_accounts(accounts)

    def setup_accounts(self, n):
        names = ["sink"] + [f"bench{i:02d}" for i in range(n)]
        # Creating accounts is independent, so do it in parallel threads...
        errs = []

        def create(name):
            try:
                self.cli.ok("create_account", name)
            except AssertionError as e:  # noqa: PERF203
                errs.append(e)
        ts = [threading.Thread(target=create, args=(nm,)) for nm in names]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        assert not errs, errs[:3]
        # ...but funding spends the faucet's nonces, one after the other.
        for nm in names[1:]:
            self.cli.ok("fund", nm, FUND)

    def bench(self, clients, duration, warmup=2.0, trace=None):
        cmd = [os.path.join(REPO, self.build_dir, "ledger-bench"),
               "--config", self.config_path, "--genesis", self.genesis,
               "--keys-dir", self.keys, "--clients", str(clients),
               "--duration", str(duration), "--warmup", str(warmup), "--prefix", "bench"]
        if trace:
            cmd += ["--trace", trace]
        out = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True,
                             timeout=duration + warmup + 120)
        if out.returncode != 0:
            raise RuntimeError(f"ledger-bench failed: {out.stderr.strip()}")
        return json.loads(out.stdout.strip().splitlines()[-1])

    def stop(self):
        try:
            self.cluster.kill()
        except Exception:  # noqa: BLE001
            pass

    def cleanup(self):
        """Delete the (large) data dirs but keep each node's node.log, so a
        strange run (a slow failover, a latency spike) can be investigated."""
        logs = os.path.join(self.dir, "logs")
        os.makedirs(logs, exist_ok=True)
        for nid in self.cluster.nodes:
            src = os.path.join(self.data_root, f"node-{nid}", "node.log")
            if os.path.exists(src):
                shutil.move(src, os.path.join(logs, f"node-{nid}.log"))
        shutil.rmtree(self.data_root, ignore_errors=True)


def say(msg):
    print(msg, flush=True)


def fmt(r):
    return (f"{r['throughput_tps']:7.0f} tx/s  p50 {r['p50_ms']:6.2f}  "
            f"p95 {r['p95_ms']:6.2f}  p99 {r['p99_ms']:6.2f} ms  errors {r['errors']}")


# --------------------------------------------------------------------------- B1
def b1(a):
    rows = []
    for rep in range(a.reps):
        env = Env(f"b1-rep{rep}", a.build_dir)
        try:
            env.start()
            for clients in a.clients_list:
                r = env.bench(clients, a.duration, a.warmup)
                r.update(rep=rep)
                rows.append(r)
                say(f"B1 rep {rep} clients {clients:>3}: {fmt(r)}")
        finally:
            env.stop()
            env.cleanup()
    return rows


# --------------------------------------------------------------------------- B2 / B3
def sweep(key, values, tag, a):
    rows = []
    for rep in range(a.reps):
        for v in values:
            env = Env(f"{tag}-{v}-rep{rep}", a.build_dir, **{key: v})
            try:
                env.start(accounts=a.fixed_clients)
                r = env.bench(a.fixed_clients, a.duration, a.warmup)
                r.update(rep=rep, value=v)
                rows.append(r)
                say(f"{tag.upper()} rep {rep} {key}={v!s:>5}: {fmt(r)}")
            finally:
                env.stop()
                env.cleanup()
    return rows


def b2(a):
    return sweep("max_entries_per_append", a.batch_values, "b2", a)


def b3(a):
    return sweep("fsync", ["entry", "batch", "none"], "b3", a)


# --------------------------------------------------------------------------- B4
def catch_up_time(env, nid, timeout=300):
    """Restart follower `nid`; seconds until it has applied everything the leader has."""
    c = env.cluster
    target = c.status(c.wait_leader(20))["last_log_index"]
    c.kill([nid])
    t0 = time.time()
    c.start([nid])
    deadline = t0 + timeout
    while time.time() < deadline:
        try:
            if c.status(nid)["applied_index"] >= target:
                return time.time() - t0
        except Exception:  # noqa: BLE001 - node still starting
            pass
        time.sleep(0.005)
    raise TimeoutError(f"node {nid} did not catch up to {target} in {timeout}s")


def b4(a):
    rows = []
    for snapshots in (False, True):
        label = "snapshots" if snapshots else "no snapshots"
        env = Env(f"b4-{'snap' if snapshots else 'nosnap'}", a.build_dir,
                  snapshot_every=1000 if snapshots else 0, fsync="none")
        try:
            env.start(accounts=32)
            c = env.cluster
            for size in a.log_sizes:
                # Grow the log to `size` entries (fsync=none just to fill it fast).
                while c.status(c.wait_leader(20))["last_log_index"] < size:
                    env.bench(32, 5, warmup=0)
                lead = c.wait_leader(20)
                st = c.status(lead)
                follower = next(n for n in c.nodes if n != lead)
                for rep in range(a.reps):
                    secs = catch_up_time(env, follower)
                    rows.append({"snapshots": snapshots, "log_size": st["last_log_index"],
                                 "target": size, "rep": rep, "seconds": secs})
                    say(f"B4 {label:>12} log {st['last_log_index']:>6}: "
                        f"restart -> caught up in {secs:6.2f}s (rep {rep})")
        finally:
            env.stop()
            env.cleanup()
    return rows


# --------------------------------------------------------------------------- B5
def leader_elected_after(env, nodes, t_kill):
    """Unix time of the first `raft_state ... role=leader` event, in the survivors'
    own node.log files, after t_kill (None if there is none)."""
    best = None
    for nid in nodes:
        path = os.path.join(env.data_root, f"node-{nid}", "node.log")
        try:
            with open(path) as f:
                lines = f.readlines()[-400:]
        except OSError:
            continue
        for line in lines:
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            t = e.get("ts_ms", 0) / 1000.0
            if e.get("event") == "raft_state" and e.get("role") == "leader" and t > t_kill:
                best = t if best is None else min(best, t)
    return best


def b5(a):
    env = Env("b5", a.build_dir)
    rows = []
    try:
        env.start(accounts=8)
        c = env.cluster
        for i in range(a.kills):
            old = c.wait_leader(20)
            trace = os.path.join(env.dir, f"trace-{i}.txt")
            p = subprocess.Popen(
                [os.path.join(REPO, env.build_dir, "ledger-bench"),
                 "--config", env.config_path, "--genesis", env.genesis, "--keys-dir", env.keys,
                 "--clients", "1", "--duration", "4", "--warmup", "0", "--prefix", "bench",
                 "--trace", trace],
                cwd=REPO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1.2)  # steady commits first
            t_kill = time.time()
            c.kill([old])
            # No polling here on purpose: hammering the survivors with `status`
            # requests while they elect a leader would load the very nodes being
            # measured. The election time is read from their own logs afterwards.
            p.wait()
            t_commit = None
            with open(trace) as f:
                for line in f:
                    end_ms, _lat, ok = line.split()
                    if ok == "1" and int(end_ms) / 1000.0 > t_kill:
                        t_commit = int(end_ms) / 1000.0
                        break
            t_leader = leader_elected_after(env, [n for n in c.nodes if n != old], t_kill)
            if t_leader and t_commit:
                rows.append({"i": i, "old_leader": old, "new_leader_s": t_leader - t_kill,
                             "first_commit_s": t_commit - t_kill})
                say(f"B5 kill {i + 1:>2}/{a.kills}: node {old} down -> new leader after "
                    f"{(t_leader - t_kill) * 1000:5.0f} ms, first commit after "
                    f"{(t_commit - t_kill) * 1000:5.0f} ms")
            else:
                say(f"B5 kill {i + 1}: no measurement (leader {t_leader}, commit {t_commit})")
            c.start([old])
            c.wait_converged(30)
            os.remove(trace)
    finally:
        env.stop()
        env.cleanup()
    return rows


# --------------------------------------------------------------------------- B6
def b6(a):
    rows = []
    for pre_vote in (True, False):
        for rep in range(a.reps):
            env = Env(f"b6-{'pv' if pre_vote else 'nopv'}-rep{rep}", a.build_dir,
                      pre_vote=pre_vote)
            try:
                env.start(accounts=4)
                c = env.cluster
                lead = c.wait_leader(20)
                term0 = c.status(lead)["term"]
                victim = next(n for n in c.nodes if n != lead)
                c.isolate(victim)
                time.sleep(a.isolate_s)
                isolated_term = c.status(victim)["term"]
                c.heal()
                time.sleep(3)  # let it rejoin and any election settle
                lead2 = c.wait_leader(20)
                term1 = c.status(lead2)["term"]
                rows.append({"pre_vote": pre_vote, "rep": rep,
                             "isolated_node_term": isolated_term,
                             "term_before": term0, "term_after": term1,
                             "term_inflation": term1 - term0,
                             "leader_changed": lead2 != lead,
                             "disruptive_election": term1 > term0})
                say(f"B6 pre_vote={pre_vote!s:5} rep {rep}: isolated node reached term "
                    f"{isolated_term}; cluster term {term0} -> {term1}, "
                    f"leader {lead} -> {lead2}")
            finally:
                env.stop()
                env.cleanup()
    return rows


# --------------------------------------------------------------------------- main
def hardware():
    def sh(cmd):
        try:
            return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout.strip()
        except Exception:  # noqa: BLE001
            return ""
    return {"cpu": sh("lscpu | sed -n 's/^Model name: *//p'"),
            "cores": os.cpu_count(),
            "memory": sh("free -h | awk '/^Mem:/{print $2}'"),
            "kernel": platform.release(),
            "disk": sh(f"df --output=source {REPO} | tail -1"),
            "commit": sh(f"git -C {REPO} rev-parse --short HEAD"),
            "date": time.strftime("%Y-%m-%d")}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--build-dir", default="build")
    ap.add_argument("--only", default="B1,B2,B3,B4,B5,B6")
    ap.add_argument("--reps", type=int, default=3)
    ap.add_argument("--duration", type=float, default=10, help="seconds measured per run")
    ap.add_argument("--warmup", type=float, default=2)
    ap.add_argument("--fixed-clients", type=int, default=16, help="clients for B2/B3")
    ap.add_argument("--kills", type=int, default=50)
    ap.add_argument("--quick", action="store_true", help="tiny smoke run")
    ap.add_argument("--out", default=os.path.join(OUT_DIR, "results.json"))
    a = ap.parse_args()

    a.clients_list = [1, 4, 16, 64]
    a.batch_values = [1, 8, 64, 256]
    a.log_sizes = [10_000, 50_000, 100_000]
    a.isolate_s = 10
    if a.quick:
        a.reps, a.duration, a.warmup, a.kills = 1, 3, 1, 3
        a.clients_list, a.log_sizes, a.isolate_s = [1, 4], [2_000, 4_000], 3

    os.makedirs(OUT_DIR, exist_ok=True)
    try:
        with open(a.out) as f:
            results = json.load(f)
    except (OSError, json.JSONDecodeError):
        results = {}
    results["meta"] = hardware()
    results["meta"].update(duration_s=a.duration, warmup_s=a.warmup, reps=a.reps,
                           fixed_clients=a.fixed_clients, quick=a.quick)

    experiments = {"B1": b1, "B2": b2, "B3": b3, "B4": b4, "B5": b5, "B6": b6}
    for name in [x.strip().upper() for x in a.only.split(",") if x.strip()]:
        say(f"== {name} ==")
        t0 = time.time()
        results[name] = experiments[name](a)
        say(f"== {name} done in {time.time() - t0:.0f}s ==")
        with open(a.out, "w") as f:  # after every experiment: a crash loses at most one
            json.dump(results, f, indent=1)
    say(f"results -> {a.out}")


if __name__ == "__main__":
    main()
