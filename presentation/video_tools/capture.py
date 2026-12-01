#!/usr/bin/env python3
"""Runs the real scenes and records every output line with its arrival time."""
import io, json, os, shutil, subprocess, sys, tempfile, time, contextlib
REPO = "/home/nikhil/Desktop/DISTRI_PROj/QuorumPay"
OUT = sys.argv[1]
sys.path.insert(0, os.path.join(REPO, "tools"))
os.chdir(REPO)
from cluster import Cluster, print_status
from ledger_cli import Cli, make_genesis

scenes = {}

def run_demo(name, script):
    t0 = time.time(); lines = []
    p = subprocess.Popen([sys.executable, "-u", script], cwd=REPO, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, text=True)
    for line in p.stdout:
        lines.append([round(time.time() - t0, 3), line.rstrip("\n")])
    p.wait()
    scenes[name] = {"lines": lines, "rc": p.returncode}
    print(name, "rc", p.returncode, len(lines), "lines", flush=True)

def session():
    tmp = tempfile.mkdtemp(prefix="ledger-video-")
    keys, genesis = make_genesis(tmp, "build")
    c = Cluster(build_dir="build", genesis=genesis)
    cli = Cli("build", keys, genesis)
    c.stop(); c.wipe()
    t0 = time.time(); lines = []
    def out(text):
        lines.append([round(time.time() - t0, 3), text])
    def cmd(shown, fn):
        out("$ " + shown)               # the renderer types this one out
        time.sleep(0.2)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            fn()
        for l in buf.getvalue().splitlines():
            out(l)
    def cli_cmd(shown, *args):
        def f():
            rc, r = cli.run(*args)
            print(json.dumps(r))
        cmd(shown, f)
    def start():
        with contextlib.redirect_stdout(io.StringIO()):
            c.start()
        lead = c.wait_leader(); c.wait_converged(20)
        print(f"started 5 nodes; node {lead} is the leader")
    cmd("tools/cluster.py start", start)
    cmd("tools/cluster.py status", lambda: print_status(c))
    cli_cmd("ledger-cli create_account alice", "create_account", "alice")
    cli_cmd("ledger-cli create_account bob", "create_account", "bob")
    cli_cmd("ledger-cli fund alice 100", "fund", "alice", 100)
    cli_cmd("ledger-cli transfer alice bob 30", "transfer", "alice", "bob", 30)
    cli_cmd("ledger-cli balance alice", "balance", "alice")
    cli_cmd("ledger-cli balance bob", "balance", "bob")
    cli_cmd("ledger-cli history alice", "history", "alice")
    c.wait_converged(20)
    cmd("tools/cluster.py status", lambda: print_status(c))
    with contextlib.redirect_stdout(io.StringIO()):
        c.stop()
    shutil.rmtree(tmp, ignore_errors=True)
    scenes["session"] = {"lines": lines, "rc": 0}
    print("session", len(lines), "lines", flush=True)

session()
run_demo("double_spend", "tools/demos/demo_double_spend.py")
run_demo("leader_failure", "tools/demos/demo_leader_failure.py")
run_demo("partition", "tools/demos/demo_partition.py")
json.dump(scenes, open(OUT, "w"), indent=1)
