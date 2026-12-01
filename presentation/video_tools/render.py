#!/usr/bin/env python3
"""Renders the captured real runs (scenes.json) into a captioned MP4."""
import json, re, subprocess, sys
from PIL import Image, ImageDraw, ImageFont
import imageio_ffmpeg

SRC, OUT = sys.argv[1], sys.argv[2]
W, H, FPS = 1280, 720, 15
BG, BAR, FG = (11, 18, 32), (30, 58, 95), (230, 237, 243)
TEAL, AMBER, GREEN, RED, GREY = (14, 124, 134), (245, 165, 36), (63, 185, 80), (248, 81, 73), (139, 148, 158)
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
MONOB = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANSB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
f_mono, f_monob = ImageFont.truetype(MONO, 19), ImageFont.truetype(MONOB, 19)
f_cap, f_capb = ImageFont.truetype(SANS, 25), ImageFont.truetype(SANSB, 25)
f_small = ImageFont.truetype(SANS, 17)
f_big, f_huge = ImageFont.truetype(SANSB, 44), ImageFont.truetype(SANSB, 70)
f_mid = ImageFont.truetype(SANS, 28)
CW = int(f_mono.getlength("M"))
LH = 26
TOP = 150          # terminal starts below the caption bar
LEFT = 36
COLS = (W - 2 * LEFT) // CW
ROWS = (H - TOP - 20) // LH

ANSI = re.compile(r"\x1b\[([0-9;]*)m")
HEX64 = re.compile(r"[0-9a-f]{64}")


def clean(line):
    """Shorten what would not fit or read well on screen (display only)."""
    line = HEX64.sub(lambda m: m.group(0)[:12] + "...", line)
    line = re.sub(r"\| peers .*", "| peers all ok", line)
    return line


def spans(line):
    """[(text, color, bold)] from a line with ANSI codes."""
    out, pos, color, bold = [], 0, FG, False
    for m in ANSI.finditer(line):
        if m.start() > pos:
            out.append((line[pos:m.start()], color, bold))
        for code in (m.group(1) or "0").split(";"):
            if code in ("0", ""):
                color, bold = FG, False
            elif code == "1":
                bold = True
            elif code == "32":
                color = GREEN
            elif code == "31":
                color = RED
        pos = m.end()
    if pos < len(line):
        out.append((line[pos:], color, bold))
    return out


def wrap(line):
    """Word-wrap one (possibly coloured) line to COLS columns; continuation rows are
    indented by 3 spaces. Returns a list of span-lists."""
    chars = []   # (char, color, bold)
    for text, color, bold in spans(line):
        chars.extend((c, color, bold) for c in text)
    rows, first = [], True
    while True:
        width = COLS if first else COLS - 3
        if len(chars) <= width:
            seg, chars = chars, []
        else:
            cut = width
            for i in range(width, 0, -1):
                if chars[i][0] == " ":
                    cut = i; break
            seg, chars = chars[:cut], chars[cut:]
            while chars and chars[0][0] == " ":
                chars = chars[1:]
        row = [] if first else [("   ", FG, False)]
        for c, color, bold in seg:
            if row and row[-1][1] == color and row[-1][2] == bold:
                row[-1] = (row[-1][0] + c, color, bold)
            else:
                row.append((c, color, bold))
        rows.append(row)
        first = False
        if not chars:
            break
    return rows


# --------------------------------------------------------------------------- timeline
def schedule(lines, session):
    """[(time, text)] with the real waiting times compressed and a reading pause
    after the lines a viewer needs to read."""
    ev, t = [], 0.0
    prev_real = 0.0
    for real, raw in lines:
        plain = ANSI.sub("", raw)
        gap = max(0.0, real - prev_real)
        prev_real = real
        if session:
            if plain.startswith("$ "):
                t += 1.2          # pause before typing the next command
            else:
                t += 0.5
        else:
            if re.match(r"^\d+\. ", plain.strip()):
                t += 1.6
            elif "✓" in plain or "PASS" in plain:
                t += 1.5
            elif plain.strip() == "":
                t += 0.15
            elif re.match(r"^\s+(\d+|node)\s", plain) and not plain.strip().startswith("node "):
                t += 0.18         # table rows come quickly
            else:
                t += min(max(gap, 0.5), 1.4)
        ev.append((t, raw))
    return ev


class Screen:
    def __init__(self):
        self.rows = []      # wrapped rows (list of span-lists)
        self.typing = None  # (full_text, start_time)

    def add(self, line):
        for r in wrap(clean(line)):
            self.rows.append(r)


def draw_frame(rows, caption, chapter, progress, cursor_text=None, show_cursor=False):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 120], fill=BAR)
    d.text((LEFT, 12), chapter, font=f_small, fill=(160, 190, 220))
    # caption, wrapped to 2 lines
    words, lines, cur = caption.split(), [], ""
    for w in words:
        if f_cap.getlength((cur + " " + w).strip()) > W - 2 * LEFT:
            lines.append(cur); cur = w
        else:
            cur = (cur + " " + w).strip()
    lines.append(cur)
    for i, l in enumerate(lines[:2]):
        d.text((LEFT, 40 + i * 36), l, font=f_cap, fill=(255, 255, 255))
    d.rectangle([0, 120, int(W * progress), 124], fill=AMBER)
    # terminal window
    vis = rows[-ROWS:] if cursor_text is None else rows[-(ROWS - 1):]
    y = TOP
    for r in vis:
        x = LEFT
        for text, color, bold in r:
            d.text((x, y), text, font=f_monob if bold else f_mono, fill=color)
            x += CW * len(text)
        y += LH
    if cursor_text is not None:
        d.text((LEFT, y), "$ ", font=f_monob, fill=AMBER)
        d.text((LEFT + 2 * CW, y), cursor_text[2:], font=f_mono, fill=(255, 255, 255))
        if show_cursor:
            cx = LEFT + CW * len(cursor_text)
            d.rectangle([cx, y + 3, cx + CW - 2, y + LH - 4], fill=(200, 200, 200))
    return img


def card(title, sub, small=None, tint=BG):
    img = Image.new("RGB", (W, H), tint)
    d = ImageDraw.Draw(img)
    size = 70
    ft = ImageFont.truetype(SANSB, size)
    while ft.getlength(title) > 820:
        size -= 2; ft = ImageFont.truetype(SANSB, size)
    d.text((80, 250), title, font=ft, fill=(255, 255, 255))
    # sub may wrap
    y = 360
    for l in sub.split("\n"):
        d.text((80, y), l, font=f_mid, fill=(200, 215, 230)); y += 44
    if small:
        d.text((80, H - 70), small, font=f_small, fill=(130, 150, 175))
    # motif: 5 nodes
    import math
    cx, cy, r = 1075, 330, 120
    pts = [(cx + r * math.cos(-math.pi / 2 + i * 2 * math.pi / 5), cy + r * math.sin(-math.pi / 2 + i * 2 * math.pi / 5)) for i in range(5)]
    for i in range(5):
        for j in range(i + 1, 5):
            d.line([pts[i], pts[j]], fill=(70, 90, 125), width=2)
    for i, (x, y2) in enumerate(pts):
        d.ellipse([x - 24, y2 - 24, x + 24, y2 + 24], fill=AMBER if i == 0 else TEAL, outline=BG, width=3)
        d.text((x - 7, y2 - 14), str(i + 1), font=ImageFont.truetype(SANSB, 24), fill=(11, 18, 32) if i == 0 else (255, 255, 255))
    return img


# --------------------------------------------------------------------------- content
CHAPTERS = [
    ("session", "1/4  Using the ledger",
     "A 5-node cluster and a few payments",
     "Real commands, real output from this project.",
     [("cluster.py start", "Start a 5-node cluster on localhost: one process per node. They elect a leader."),
      ("cluster.py status", "status shows every node: same leader, same term, same log index and the same state hash."),
      ("create_account alice", "Create accounts. Each command signs a transaction and sends it to the cluster."),
      ("fund alice", "Fund alice from the genesis faucet account."),
      ("transfer alice bob", "Send 30 from alice to bob. The reply comes after the payment is applied: OK, at log index 5."),
      ("balance alice", "Balances are read linearizably (ReadIndex), so they always show the latest committed state."),
      ("history alice", "History lists every payment with its transaction id (shortened here to fit the screen)."),
      ("applied 5", "All 5 nodes applied index 5 and have the same state hash: identical balances everywhere.")]),
    ("double_spend", "2/4  Demo: double spend",
     "Double spend, replay and forgery",
     "Two conflicting payments, sent to two nodes at the same moment.",
     [("Starting a fresh", "Demo 1: a fresh cluster. Alice has 100. She will try to spend the same money twice."),
      ("1. Double spend", "Two different payments with the SAME nonce go to two different nodes at the same moment."),
      ("pay bob   80", "Exactly one wins. The other gets BAD_NONCE: its nonce was already used. Alice pays once."),
      ("2. Overdraft", "Two honest payments of 80 from 100: the second fails with INSUFFICIENT_FUNDS."),
      ("3. Replay", "Resending a signed payment returns its ORIGINAL result. The money does not move twice."),
      ("BAD_SIGNATURE", "A payment altered on the way no longer matches the signature and is refused."),
      ("4. Every node", "All five nodes end with the same state hash, and the total supply never changed.")]),
    ("leader_failure", "3/4  Demo: leader failure",
     "Kill the leader while payments flow",
     "A crash with no warning, under continuous load.",
     [("Starting a fresh", "Demo 2: a fresh cluster with 8 funded accounts."),
      ("1. 4 clients", "Four clients send payments continuously."),
      ("2. SIGKILL", "Now we SIGKILL the leader process: a hard crash, no goodbye."),
      ("took over", "A new leader is elected in about 300 ms and the first new payment commits right after."),
      ("3. Restart", "Restart the dead node: it recovers from its own write-ahead log and catches up."),
      ("4. Check", "The checker compares every payment clients were told succeeded with the real ledger."),
      ("PASS", "Every acknowledged payment is in the ledger exactly once. Nothing lost, nothing doubled."),
      ("all 5 nodes hold", "All five nodes agree again, and no money was created or destroyed.")]),
    ("partition", "4/4  Demo: network partition",
     "Split the network, then heal it",
     "The old leader ends up on the minority side.",
     [("Starting a fresh", "Demo 3: a fresh cluster. We will cut the network in two."),
      ("1. Partition", "The leader lands on the small side (2 of 5 nodes). The majority side elects a new leader."),
      ("accepted into its log", "The cut-off leader still accepts a write into its log..."),
      ("never commits", "...but it never commits: 2 of 5 is not a majority."),
      ("no answer at all", "It also refuses to answer reads rather than risk returning stale data."),
      ("meanwhile payments", "Meanwhile payments keep committing on the majority side."),
      ("2. Heal", "Heal the network: the old leader sees the higher term and steps down."),
      ("3. Pre-vote", "Last: a follower cut off alone comes back without disturbing the leader (pre-vote)."),
      ("pre-candidate", "It kept asking for pre-votes, got none, and never raised its term."),
      ("all 5 nodes hold", "Final check: identical state on all five nodes.")]),
]


def main():
    scenes = json.load(open(SRC))
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    p = subprocess.Popen([ff, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                          "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
                          "-preset", "medium", "-movflags", "+faststart", OUT], stdin=subprocess.PIPE)
    total_frames = [0]

    def put(img, seconds):
        raw = img.tobytes()
        for _ in range(max(1, int(seconds * FPS))):
            p.stdin.write(raw); total_frames[0] += 1

    # intro
    put(card("QuorumPay", "A crash-fault-tolerant payment ledger on Raft\nLive demo: real runs of the real system", "replicated  |  signed transfers  |  exactly-once  |  fault-tolerant"), 5)

    for ci, (key, chapter, title, sub, caps) in enumerate(CHAPTERS):
        print("CHAPTER", ci + 1, chapter, round(total_frames[0] / FPS, 1), flush=True)
        put(card(title, sub, chapter), 3)
        sc = scenes[key]
        ev = schedule(sc["lines"], session=(key == "session"))
        screen = Screen()
        caption = caps[0][1]
        pending = list(caps)
        total_t = ev[-1][0] + 3.0
        t = 0.0
        # frame loop driven by events
        idx = 0
        typing = None   # (text, t_start)
        frames_t = 0.0
        step = 1.0 / FPS
        end_t = ev[-1][0] + 3.5
        while frames_t < end_t:
            # new events
            while idx < len(ev) and ev[idx][0] <= frames_t and typing is None:
                et, raw = ev[idx]
                plain = ANSI.sub("", raw)
                if plain.startswith("$ ") and typing is None and key == "session":
                    typing = (plain, frames_t, idx)
                    break
                screen.add(raw); idx += 1
                for k, (needle, cap) in enumerate(pending):
                    if needle in plain:
                        caption = cap; pending = pending[k + 1:]; break
            cur = None; blink = int(frames_t * 2) % 2 == 0
            if typing is not None:
                text, ts, tidx = typing
                n = min(len(text), 2 + int((frames_t - ts) / 0.04))
                cur = text[:n]
                if n >= len(text) and frames_t - ts > len(text) * 0.04 + 0.35:
                    # command "entered": commit it to the screen
                    screen.rows.append([("$ ", AMBER, True), (text[2:], (255, 255, 255), False)])
                    for k, (needle, cap) in enumerate(pending):
                        if needle in text:
                            caption = cap; pending = pending[k + 1:]; break
                    typing = None; cur = None; idx = tidx + 1
            img = draw_frame(screen.rows, caption, chapter, frames_t / end_t, cur, blink)
            put(img, step)
            frames_t += step
    put(card("Thank you", "Raft from scratch  |  tested under random failures  |  recovers after crashes", "QuorumPay"), 6)
    p.stdin.close(); p.wait()
    print("frames", total_frames[0], "seconds", round(total_frames[0] / FPS))


main()
