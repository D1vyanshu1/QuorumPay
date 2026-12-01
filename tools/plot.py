#!/usr/bin/env python3
"""Turn benchmark results into graphs in docs/img/.

    tools/plot.py                                   # results/bench/results.json -> docs/img/*.png
    tools/plot.py --results other.json --out-dir /tmp/img

One graph per experiment (b1_latency_throughput.png, b2_batching.png,
b3_durability.png, b4_recovery.png, b5_failover.png, b6_prevote.png). Bars and
points are the MEDIAN of the repetitions; the whiskers span min..max, so you can
see how much runs differ. It also prints a markdown summary of every table,
which docs/benchmarks.md is written from.
"""

import argparse
import json
import os
import statistics
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLUE, ORANGE, GREEN, RED, GREY = "#2b6cb0", "#dd6b20", "#2f855a", "#c53030", "#718096"

plt.rcParams.update({"figure.dpi": 130, "axes.spines.top": False, "axes.spines.right": False,
                     "axes.grid": True, "grid.alpha": 0.25, "font.size": 10})


def agg(rows, key, field):
    """{key value: (median, min, max, n)} of `field` over the repetitions. The
    median, because one unlucky run (an election in the middle of it) must not
    drag the headline number."""
    groups = {}
    for r in rows:
        groups.setdefault(r[key], []).append(r[field])
    return {k: (statistics.median(v), min(v), max(v), len(v)) for k, v in groups.items()}


def whiskers(stats):
    return [[m - lo for m, lo, _, _ in stats], [hi - m for m, _, hi, _ in stats]]


def save(fig, out_dir, name):
    path = os.path.join(out_dir, name)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)
    print(f"wrote {os.path.relpath(path, REPO)}")


def title_suffix(meta):
    return f"({meta.get('reps', '?')} reps, {meta.get('duration_s', '?')}s each)"


# --------------------------------------------------------------------------- B1
def plot_b1(rows, meta, out_dir):
    clients = sorted({r["clients"] for r in rows})
    tps = agg(rows, "clients", "throughput_tps")
    p50 = agg(rows, "clients", "p50_ms")
    p99 = agg(rows, "clients", "p99_ms")
    fig, ax = plt.subplots(figsize=(6.2, 4.2))
    x = [tps[c][0] for c in clients]
    for label, st, color in (("p50", p50, BLUE), ("p99", p99, ORANGE)):
        y = [st[c][0] for c in clients]
        ax.errorbar(x, y, yerr=whiskers([st[c] for c in clients]), marker="o", color=color,
                    label=label, capsize=3)
    for c in clients:
        ax.annotate(f"{c} cl.", (tps[c][0], p99[c][0]), textcoords="offset points",
                    xytext=(5, 6), fontsize=8, color=GREY)
    ax.set_xlabel("throughput (committed tx/s)")
    ax.set_ylabel("commit latency (ms)")
    ax.set_title(f"B1: latency vs. load {title_suffix(meta)}")
    ax.legend()
    save(fig, out_dir, "b1_latency_throughput.png")
    print("\n### B1\n\n| clients | tx/s | p50 ms | p95 ms | p99 ms |\n|---|---|---|---|---|")
    p95 = agg(rows, "clients", "p95_ms")
    for c in clients:
        print(f"| {c} | {tps[c][0]:.0f} | {p50[c][0]:.1f} | {p95[c][0]:.1f} | {p99[c][0]:.1f} |")


# --------------------------------------------------------------------------- B2 / B3
def bar_pair(rows, order, xlabel, title, fname, meta, out_dir, labels=None):
    tps = agg(rows, "value", "throughput_tps")
    p99 = agg(rows, "value", "p99_ms")
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9, 3.8))
    names = [str(labels.get(v, v)) if labels else str(v) for v in order]
    for ax, st, color, ylabel in ((a1, tps, BLUE, "throughput (tx/s)"),
                                  (a2, p99, ORANGE, "p99 latency (ms)")):
        s = [st[v] for v in order]
        ax.bar(names, [m for m, *_ in s], yerr=whiskers(s), color=color, capsize=4)
        for i, (m, *_rest) in enumerate(s):
            ax.text(i, m, f"{m:.0f}" if m >= 100 else f"{m:.1f}", ha="center", va="bottom",
                    fontsize=8)
        ax.set_xlabel(xlabel)
        ax.set_ylabel(ylabel)
    fig.suptitle(f"{title} ({meta.get('fixed_clients', '?')} clients, {title_suffix(meta)[1:]}")
    save(fig, out_dir, fname)
    p50 = agg(rows, "value", "p50_ms")
    print(f"\n### {title.split(':')[0]}\n\n| {xlabel} | tx/s | p50 ms | p99 ms |\n|---|---|---|---|")
    for v in order:
        print(f"| {v} | {tps[v][0]:.0f} | {p50[v][0]:.1f} | {p99[v][0]:.1f} |")


# --------------------------------------------------------------------------- B4
def plot_b4(rows, meta, out_dir):
    fig, ax = plt.subplots(figsize=(6.2, 4.2))
    print("\n### B4\n\n| log entries | without snapshots (s) | with snapshots (s) |\n|---|---|---|")
    table = {}
    for snap, color, label in ((False, RED, "full WAL replay (no snapshots)"),
                               (True, GREEN, "snapshot + tail")):
        sub = [r for r in rows if r["snapshots"] == snap]
        # Group by the actual log length (the log is grown in steps, so it
        # overshoots each target a little).
        st = agg(sub, "log_size", "seconds")
        sizes = sorted(st)
        ax.errorbar(sizes, [st[s][0] for s in sizes], yerr=whiskers([st[s] for s in sizes]),
                    marker="o", color=color, label=label, capsize=3)
        table[snap] = (sizes, st)
    for s_off, s_on in zip(table[False][0], table[True][0]):
        print(f"| ~{round(s_off, -3):,} | {table[False][1][s_off][0]:.2f} | "
              f"{table[True][1][s_on][0]:.2f} |")
    ax.set_xlabel("log length when the node restarted (entries)")
    ax.set_ylabel("restart → caught up (s)")
    ax.set_title(f"B4: recovery time {title_suffix(meta)}")
    ax.legend()
    save(fig, out_dir, "b4_recovery.png")


# --------------------------------------------------------------------------- B5
def pct(sorted_vals, p):
    return sorted_vals[min(len(sorted_vals) - 1, int(p * len(sorted_vals)))]


def plot_b5(rows, meta, out_dir):
    leader = sorted(r["new_leader_s"] * 1000 for r in rows)
    commit = sorted(r["first_commit_s"] * 1000 for r in rows)
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(9.5, 3.8))
    bins = 20
    a1.hist([leader, commit], bins=bins, label=["new leader elected", "first commit"],
            color=[BLUE, ORANGE])
    a1.set_xlabel("time after leader kill (ms)")
    a1.set_ylabel("number of kills")
    a1.legend()
    for vals, color, label in ((leader, BLUE, "new leader elected"),
                               (commit, ORANGE, "first commit")):
        a2.step(vals, [(i + 1) / len(vals) for i in range(len(vals))], where="post",
                color=color, label=label)
    a2.set_xlabel("time after leader kill (ms)")
    a2.set_ylabel("fraction of kills")
    a2.legend(loc="lower right")
    fig.suptitle(f"B5: failover time, {len(rows)} leader kills")
    save(fig, out_dir, "b5_failover.png")
    print(f"\n### B5 ({len(rows)} kills)\n\n| | p50 ms | p95 ms | p99 ms | max ms |\n|---|---|---|---|---|")
    for name, v in (("new leader elected", leader), ("first commit", commit)):
        print(f"| {name} | {pct(v, .5):.0f} | {pct(v, .95):.0f} | {pct(v, .99):.0f} | {v[-1]:.0f} |")


# --------------------------------------------------------------------------- B6
def plot_b6(rows, meta, out_dir):
    def vals(pv, f):
        return [r[f] for r in rows if r["pre_vote"] == pv]
    fig, (a1, a2) = plt.subplots(1, 2, figsize=(8.5, 3.8))
    labels = ["without pre-vote", "with pre-vote"]
    for ax, field, ylabel in ((a1, "isolated_node_term", "term the isolated node reached"),
                              (a2, "term_inflation", "cluster term increase after rejoin")):
        m = [statistics.mean(vals(False, field)), statistics.mean(vals(True, field))]
        ax.bar(labels, m, color=[RED, GREEN])
        for i, v in enumerate(m):
            ax.text(i, v, f"{v:.1f}", ha="center", va="bottom", fontsize=9)
        ax.set_ylabel(ylabel)
    fig.suptitle("B6: one node isolated for a while, then healed")
    save(fig, out_dir, "b6_prevote.png")
    print("\n### B6\n\n| pre-vote | isolated node's term | cluster term before → after | disruptive elections |\n|---|---|---|---|")
    for pv in (False, True):
        rs = [r for r in rows if r["pre_vote"] == pv]
        disrupt = sum(1 for r in rs if r["disruptive_election"])
        print(f"| {'on' if pv else 'off'} | {statistics.mean(r['isolated_node_term'] for r in rs):.1f} "
              f"| {statistics.mean(r['term_before'] for r in rs):.0f} → "
              f"{statistics.mean(r['term_after'] for r in rs):.1f} | {disrupt} of {len(rs)} |")


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--results", default=os.path.join(REPO, "results", "bench", "results.json"))
    ap.add_argument("--out-dir", default=os.path.join(REPO, "docs", "img"))
    a = ap.parse_args()
    try:
        with open(a.results) as f:
            res = json.load(f)
    except OSError as e:
        sys.exit(f"cannot read {a.results}: {e} (run tools/bench.py first)")
    os.makedirs(a.out_dir, exist_ok=True)
    meta = res.get("meta", {})

    if res.get("B1"):
        plot_b1(res["B1"], meta, a.out_dir)
    if res.get("B2"):
        bar_pair(res["B2"], [1, 8, 64, 256], "max_entries_per_append",
                 "B2: batching", "b2_batching.png", meta, a.out_dir)
    if res.get("B3"):
        bar_pair(res["B3"], ["entry", "batch", "none"], "fsync policy",
                 "B3: durability cost", "b3_durability.png", meta, a.out_dir,
                 labels={"entry": "per entry", "batch": "group commit", "none": "none (unsafe)"})
    if res.get("B4"):
        plot_b4(res["B4"], meta, a.out_dir)
    if res.get("B5"):
        plot_b5(res["B5"], meta, a.out_dir)
    if res.get("B6"):
        plot_b6(res["B6"], meta, a.out_dir)


if __name__ == "__main__":
    main()
