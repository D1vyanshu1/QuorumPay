const pptxgen = require("pptxgenjs");
const fs = require("fs");
const React = require("react");
const ReactDOMServer = require("react-dom/server");
const sharp = require("sharp");
const fa = require("react-icons/fa");
const SKILL = "/home/nikhil/.claude/skills/synced/0b6b76c6-d96b-4a6c-b845-c80830d18af1_03012b68-28d7-4e06-aa8b-801e9a846b6d/pptx";
const { applyTheme } = require(SKILL + "/scripts/apply_theme.js");

const OUT = "/home/nikhil/Desktop/DISTRI_PROj/QuorumPay/presentation/QuorumPay.pptx";
const VIDEO = "/home/nikhil/Desktop/DISTRI_PROj/QuorumPay/presentation/QuorumPay_demo.mp4";

const THEME = {
  name: "QuorumPay",
  headFontFace: "Cambria",
  bodyFontFace: "Calibri",
  colors: {
    dk1: "0B1220", lt1: "FFFFFF", dk2: "1E3A5F", lt2: "EEF2F7",
    accent1: "0E7C86", accent2: "F5A524", accent3: "D64545",
    accent4: "2F855A", accent5: "5B6B8C", accent6: "7C5CBF",
    hlink: "0E7C86", folHlink: "5B6B8C",
  },
};

async function icon(name, color = "#FFFFFF", size = 256) {
  const svg = ReactDOMServer.renderToStaticMarkup(React.createElement(fa[name], { color, size: String(size) }));
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

(async () => {
  const pres = new pptxgen();
  pres.layout = "LAYOUT_16x9"; // 10 x 5.625
  pres.title = "QuorumPay";
  pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
  const C = pres.SchemeColor;

  pres.defineSlideMaster({
    title: "DARK", background: { color: C.text1 }, objects: [],
    slideNumber: { x: 9.2, y: 5.25, w: 0.5, h: 0.25, fontSize: 10, color: C.accent5 },
  });
  pres.defineSlideMaster({
    title: "CONTENT", background: { color: C.background1 },
    objects: [{
      placeholder: {
        options: { name: "title", type: "title", x: 0.5, y: 0.3, w: 9.0, h: 0.8, fontSize: 30, bold: true,
                   fontFace: "Cambria", color: C.text2, align: "left", valign: "middle", margin: 0 },
        text: "",
      },
    }],
    slideNumber: { x: 9.2, y: 5.25, w: 0.5, h: 0.25, fontSize: 10, color: C.accent5 },
  });

  const bg = (s, txt, opts) => s.addText(txt, Object.assign({ isTextBox: true, margin: 0 }, opts));
  const title = (s, t) => s.addText(t, { placeholder: "title" });

  const I = {};
  for (const [k, n] of Object.entries({
    shield: "FaShieldAlt", coins: "FaCoins", sync: "FaSyncAlt", db: "FaDatabase", lock: "FaLock", check: "FaCheckCircle",
    vote: "FaVoteYea", clock: "FaClock", copy: "FaCopy", eye: "FaEye", cam: "FaCamera", cube: "FaCubes", flask: "FaFlask",
    bug: "FaBug", server: "FaServer", key: "FaKey", history: "FaHistory", bolt: "FaBolt", plug: "FaPlug",
    cut: "FaCut", redo: "FaRedoAlt", users: "FaUsers", bulb: "FaLightbulb", search: "FaSearch", layers: "FaLayerGroup",
    random: "FaRandom", hdd: "FaHdd", user: "FaUser", ban: "FaBan",
  })) I[k] = await icon(n);

  const card = (s, x, y, w, h, name, fill) =>
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.08, fill: { color: fill || C.background2 }, line: { color: fill || C.background2, width: 0 }, objectName: name });
  const dot = (s, x, y, d, img, col, name) => {
    s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: col }, line: { color: col, width: 0 }, objectName: name + " badge" });
    s.addImage({ data: img, x: x + d * 0.26, y: y + d * 0.26, w: d * 0.48, h: d * 0.48, objectName: name + " icon", altText: name });
  };
  const numDot = (s, x, y, d, n, col, name) => {
    s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: col }, line: { color: col, width: 0 }, objectName: name + " badge" });
    bg(s, String(n), { x, y, w: d, h: d, align: "center", valign: "middle", fontSize: 15, bold: true, color: C.background1, objectName: name + " number" });
  };
  const arrow = (s, x1, y1, x2, y2, col, name) =>
    s.addShape(pres.shapes.LINE, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
      flipH: x2 < x1, flipV: y2 < y1, line: { color: col, width: 2.25, endArrowType: "triangle" }, objectName: name });
  const meshDots = (s, cx, cy, r, nodeR, prefix, lineCol) => {
    const pts = [];
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[j];
      s.addShape(pres.shapes.LINE, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), flipV: (x2 - x1) * (y2 - y1) < 0, line: { color: lineCol, width: 1.25 }, objectName: `${prefix} mesh ${i}-${j}` });
    }
    pts.forEach(([x, y], i) => {
      const lead = i === 0;
      s.addShape(pres.shapes.OVAL, { x: x - nodeR, y: y - nodeR, w: nodeR * 2, h: nodeR * 2, fill: { color: lead ? C.accent2 : C.accent1 }, line: { color: C.text1, width: 2 }, objectName: `${prefix} node ${i + 1}` });
      bg(s, String(i + 1), { x: x - nodeR, y: y - nodeR, w: nodeR * 2, h: nodeR * 2, align: "center", valign: "middle", fontSize: nodeR > 0.25 ? 16 : 11, bold: true, color: lead ? C.text1 : C.background1, objectName: `${prefix} node ${i + 1} label` });
    });
    return pts;
  };

  // ================================================================ 1 Title
  {
    const s = pres.addSlide({ masterName: "DARK" });
    bg(s, "QuorumPay", { x: 0.6, y: 1.3, w: 5.2, h: 1.0, fontFace: "Cambria", fontSize: 54, bold: true, color: C.background1, objectName: "Title" });
    bg(s, "A payment ledger that keeps working when machines fail", { x: 0.6, y: 2.4, w: 4.9, h: 1.0, fontSize: 22, color: C.background2, valign: "top", objectName: "Subtitle" });
    bg(s, "Built from scratch in C++ on the Raft consensus algorithm", { x: 0.6, y: 3.65, w: 4.9, h: 0.6, fontSize: 15, color: C.accent2, bold: true, valign: "top", objectName: "Tagline" });
    bg(s, "Distributed Systems project", { x: 0.6, y: 4.9, w: 4, h: 0.3, fontSize: 12, color: C.accent5, objectName: "Context" });
    const pts = meshDots(s, 7.6, 2.75, 1.45, 0.3, "title", C.accent5);
    bg(s, "leader", { x: pts[0][0] + 0.38, y: pts[0][1] - 0.12, w: 0.8, h: 0.25, fontSize: 11, italic: true, color: C.accent2, objectName: "leader label" });
    s.addNotes("QuorumPay is a small payment ledger, a bit like a bank's book of accounts. The unusual part is that it is not stored on one machine. It is copied on five nodes (the five circles) that always agree. The amber node is the current leader. In this talk: the problem, how we built the solution step by step, why we made each design decision, how the pieces work, and a short live demo.");
  }

  // ================================================================ 2 Introduction
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "What is QuorumPay?");
    const rows = [
      ["user", C.accent1, "A small bank ledger", "People hold accounts and send each other money with signed transfers."],
      ["copy", C.accent5, "Five copies that always agree", "The ledger lives on five nodes (processes) that agree on every payment before it counts."],
      ["shield", C.accent4, "Keeps working through failures", "Nodes can crash, restart or lose the network, and no acknowledged payment is lost or doubled."],
    ];
    rows.forEach(([ic, col, h, d], i) => {
      const y = 1.4 + i * 1.2;
      dot(s, 0.5, y, 0.7, I[ic], col, h);
      bg(s, h, { x: 1.4, y: y - 0.02, w: 4.4, h: 0.35, fontSize: 18, bold: true, color: C.text2, objectName: h + " title" });
      bg(s, d, { x: 1.4, y: y + 0.36, w: 4.4, h: 0.7, fontSize: 14, color: C.text1, valign: "top", objectName: h + " text" });
    });
    card(s, 6.2, 1.35, 3.3, 3.5, "mesh card");
    meshDots(s, 7.85, 3.1, 0.95, 0.22, "intro", C.accent5);
    bg(s, "five nodes, one shared truth", { x: 6.2, y: 4.3, w: 3.3, h: 0.35, align: "center", fontSize: 13, italic: true, color: C.text2, objectName: "mesh caption" });
    s.addNotes("Keep this slide simple and in plain words. A ledger is a record of who owns what. Ours has accounts and transfers, protected by digital signatures. The key idea is that the record is kept on five nodes that agree with each other, so the system survives when some of them fail.");
  }

  // ================================================================ 3 The problem
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "The problem: one server is not enough");
    const probs = [
      ["bolt", C.accent3, "The server crashes", "It says \"payment OK\" and dies. Was the payment saved? If the disk lost it, money vanished."],
      ["redo", C.accent2, "The reply gets lost", "The client does not know if the payment went through, so it sends it again. Is the money paid twice?"],
      ["cut", C.accent6, "The network splits", "With several servers, a split can leave two sides each believing they are in charge."],
    ];
    probs.forEach(([ic, col, h, d], i) => {
      const x = 0.5 + i * 3.05;
      card(s, x, 1.4, 2.85, 2.6, "problem " + h);
      dot(s, x + 0.25, 1.62, 0.7, I[ic], col, h);
      bg(s, h, { x: x + 0.25, y: 2.5, w: 2.4, h: 0.4, fontSize: 17, bold: true, color: C.text2, objectName: h + " title" });
      bg(s, d, { x: x + 0.25, y: 2.92, w: 2.4, h: 1.0, fontSize: 13, color: C.text1, valign: "top", objectName: h + " text" });
    });
    bg(s, [
      { text: "So we need: ", options: { bold: true, color: C.accent1 } },
      { text: "several copies of the ledger that stay identical, a way to retry safely, and a rule for who decides when the network splits." },
    ], { x: 0.5, y: 4.3, w: 9.0, h: 0.7, fontSize: 16, color: C.text1, valign: "top", objectName: "need" });
    s.addNotes("These are the three classic problems of distributed systems. First: durability. Second: retries, because a client cannot tell a lost request from a lost reply. Third: split brain, where two groups of machines both think they are the boss. Every design decision later in the talk answers one of these.");
  }

  // ================================================================ 4 Goals
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "What we promise");
    const items = [
      ["coins", C.accent1, "Never lose a payment", "A payment is acknowledged only after a majority of nodes have stored it on disk."],
      ["shield", C.accent3, "Never apply a payment twice", "Signatures, per-account numbers and a safe retry rule: at most once."],
      ["sync", C.accent4, "Keep serving", "As long as a majority of nodes can talk to each other, the ledger keeps accepting and answering."],
    ];
    items.forEach(([ic, col, h, d], i) => {
      const x = 0.5 + i * 3.05;
      card(s, x, 1.4, 2.85, 2.7, "card " + h);
      dot(s, x + 0.25, 1.6, 0.7, I[ic], col, h);
      bg(s, h, { x: x + 0.25, y: 2.4, w: 2.4, h: 0.6, fontSize: 15, bold: true, color: C.text2, valign: "middle", objectName: h + " title" });
      bg(s, d, { x: x + 0.25, y: 3.08, w: 2.4, h: 0.95, fontSize: 12, color: C.text1, valign: "top", objectName: h + " text" });
    });
    bg(s, [
      { text: "A majority is the key word. ", options: { bold: true, color: C.accent1 } },
      { text: "Two majorities always overlap in at least one node, so two sides of a split can never both make progress." },
    ], { x: 0.5, y: 4.4, w: 9.0, h: 0.7, fontSize: 15, color: C.text1, valign: "top", objectName: "majority note" });
    s.addNotes("These are the three promises that answer the three problems. The idea of a majority (quorum) is what the project is named after: any two majorities share a node, so a minority group can never commit anything that the majority could contradict.");
  }

  // ================================================================ 5 Core idea
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "The core idea: agree on one shared log");
    const rowsY = [1.4, 2.15, 2.9];
    const labels = ["Leader", "Follower", "Follower"];
    const cols = [C.accent2, C.accent1, C.accent1];
    rowsY.forEach((y, r) => {
      bg(s, labels[r], { x: 0.5, y, w: 1.2, h: 0.55, fontSize: 14, bold: true, color: C.text2, valign: "middle", objectName: "row label " + r });
      ["pay 1", "pay 2", "pay 3", "pay 4"].forEach((t, i) => {
        s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 1.8 + i * 0.95, y, w: 0.85, h: 0.55, rectRadius: 0.06, fill: { color: cols[r] }, line: { color: cols[r], width: 0 }, objectName: `log ${r}-${i}` });
        bg(s, t, { x: 1.8 + i * 0.95, y, w: 0.85, h: 0.55, align: "center", valign: "middle", fontSize: 12, bold: true, color: r === 0 ? C.text1 : C.background1, objectName: `log ${r}-${i} text` });
      });
      arrow(s, 5.7, y + 0.275, 6.3, y + 0.275, C.accent5, "apply arrow " + r);
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 6.4, y, w: 1.6, h: 0.55, rectRadius: 0.06, fill: { color: C.text2 }, line: { color: C.text2, width: 0 }, objectName: "ledger " + r });
      bg(s, "same balances", { x: 6.4, y, w: 1.6, h: 0.55, align: "center", valign: "middle", fontSize: 12, bold: true, color: C.background1, objectName: "ledger " + r + " text" });
    });
    arrow(s, 2.2, 1.95, 2.2, 2.15, C.accent2, "copy arrow 1");
    arrow(s, 3.1, 2.7, 3.1, 2.9, C.accent2, "copy arrow 2");
    bg(s, "copied in the same order", { x: 8.2, y: 1.6, w: 1.4, h: 0.9, fontSize: 11, italic: true, color: C.accent5, valign: "top", objectName: "copy caption" });
    bg(s, [
      { text: "Agree on the order of payments, not on the balances. ", options: { bold: true, color: C.accent1 } },
      { text: "If every node applies the same payments in the same order, every node ends up with the same balances. Raft is the algorithm that keeps the log identical on all nodes." },
    ], { x: 0.5, y: 3.8, w: 9.0, h: 0.8, fontSize: 15, color: C.text1, valign: "top", objectName: "idea text" });
    bg(s, "Why Raft: leader-based and designed to be understandable, so we could implement it fully and test it deeply.", { x: 0.5, y: 4.65, w: 9.0, h: 0.4, fontSize: 13, italic: true, color: C.accent5, objectName: "why raft" });
    s.addNotes("This is state machine replication, the idea underneath everything. We do not copy balances around. We copy an ordered list of payments (the log), and every node replays that list into its own ledger. If the replay is deterministic, the results are identical. Raft solves the hard part: keeping that list identical on all nodes even when nodes crash or messages are lost. We chose Raft because it is designed to be understandable and has a clear leader.");
  }

  // ================================================================ 6 How we built it
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "How we built it: one layer at a time");
    const steps = [
      ["Foundations", "Keys, signatures and the ledger rules, tested on their own."],
      ["Raft in a simulator", "Leader election first, on a fake network we can replay exactly."],
      ["Replication and reads", "Copying the log, the commit rule and safe reads."],
      ["Real nodes", "Network layer and node processes around one event loop."],
      ["Clients", "ledger-cli: sign, find the leader, retry safely."],
      ["Durability", "Write-ahead log, snapshots and crash recovery."],
      ["Hard cases", "Pre-vote, history checker, chaos tests and demos."],
      ["Measure and explain", "Benchmarks and docs, and what they taught us."],
    ];
    steps.forEach(([h, d], i) => {
      const x = 0.5 + (i % 4) * 2.3, y = 1.35 + Math.floor(i / 4) * 1.7;
      card(s, x, y, 2.15, 1.55, "step " + h);
      numDot(s, x + 0.15, y + 0.15, 0.42, i + 1, i < 2 ? C.accent1 : i < 5 ? C.accent4 : C.accent6, "step " + (i + 1));
      bg(s, h, { x: x + 0.65, y: y + 0.15, w: 1.45, h: 0.42, fontSize: 13, bold: true, color: C.text2, valign: "middle", objectName: "step " + (i + 1) + " title" });
      bg(s, d, { x: x + 0.15, y: y + 0.7, w: 1.88, h: 0.8, fontSize: 11, color: C.text1, valign: "top", objectName: "step " + (i + 1) + " text" });
    });
    bg(s, [
      { text: "Rule we followed: ", options: { bold: true, color: C.accent1 } },
      { text: "each step adds one idea and ends with something we can run and test, before the next layer sits on top of it." },
    ], { x: 0.5, y: 4.8, w: 9.0, h: 0.4, fontSize: 13, color: C.text1, valign: "top", objectName: "rule" });
    s.addNotes("We built bottom-up. Consensus bugs are very hard to find once everything is wired together, so each layer was finished and tested before the next one. Raft was developed first inside a simulator, long before any real network existed. Only then did we add real sockets and processes, then clients, then durability, then the hard failure cases, and finally measurement.");
  }

  // ================================================================ 7 Decision: Raft as pure logic
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Decision 1: keep Raft free of I/O");
    // inputs
    ["tick()", "step(msg)", "propose(data)"].forEach((t, i) => {
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y: 1.4 + i * 0.6, w: 1.4, h: 0.45, rectRadius: 0.06, fill: { color: C.accent5 }, line: { color: C.accent5, width: 0 }, objectName: "input " + t });
      bg(s, t, { x: 0.5, y: 1.4 + i * 0.6, w: 1.4, h: 0.45, align: "center", valign: "middle", fontSize: 12, bold: true, color: C.background1, objectName: "input " + t + " text" });
      arrow(s, 1.9, 1.62 + i * 0.6, 2.3, 1.95, C.accent5, "in arrow " + i);
    });
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 2.3, y: 1.4, w: 1.5, h: 1.45, rectRadius: 0.08, fill: { color: C.text2 }, line: { color: C.text2, width: 0 }, objectName: "RaftCore" });
    bg(s, [{ text: "RaftCore", options: { bold: true, fontSize: 15, breakLine: true } }, { text: "pure logic", options: { fontSize: 11 } }], { x: 2.3, y: 1.4, w: 1.5, h: 1.45, align: "center", valign: "middle", color: C.background1, objectName: "RaftCore text" });
    arrow(s, 3.8, 2.12, 4.2, 2.12, C.text2, "out arrow");
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 4.2, y: 1.4, w: 1.6, h: 1.45, rectRadius: 0.08, fill: { color: C.accent1 }, line: { color: C.accent1, width: 0 }, objectName: "Ready" });
    bg(s, [{ text: "Ready", options: { bold: true, fontSize: 15, breakLine: true } }, { text: "what to store, send and apply", options: { fontSize: 11 } }], { x: 4.3, y: 1.4, w: 1.4, h: 1.45, align: "center", valign: "middle", color: C.background1, objectName: "Ready text" });
    bg(s, "The node then does the real work, in this order:", { x: 0.5, y: 3.15, w: 5.3, h: 0.3, fontSize: 12, italic: true, color: C.accent5, objectName: "node order" });
    ["Persist", "Send", "Apply", "Answer"].forEach((t, i) => {
      s.addShape(pres.shapes.CHEVRON, { x: 0.5 + i * 1.35, y: 3.5, w: 1.35, h: 0.6, fill: { color: i === 0 ? C.accent1 : C.text2 }, line: { color: C.background1, width: 0 }, objectName: "node step " + t });
      bg(s, t, { x: 0.5 + i * 1.35 + 0.38, y: 3.5, w: 0.8, h: 0.6, fontSize: 12, bold: true, color: C.background1, valign: "middle", objectName: "node step " + t + " label" });
    });
    bg(s, "Rule: nothing is sent until it is safely on disk.", { x: 0.5, y: 4.25, w: 5.3, h: 0.3, fontSize: 12, color: C.text1, objectName: "rule line" });
    // why
    bg(s, "Why we chose this", { x: 6.2, y: 1.35, w: 3.3, h: 0.35, fontSize: 17, bold: true, color: C.accent1, objectName: "why header" });
    const why = [
      ["flask", "Testable: five Rafts run in a simulator with a fake clock and network."],
      ["redo", "Replayable: a failure found with a random seed can be repeated exactly."],
      ["lock", "One place enforces the persist-before-send rule."],
    ];
    why.forEach(([ic, t], i) => {
      dot(s, 6.2, 1.85 + i * 0.85, 0.5, I[ic], C.accent1, "why " + i);
      bg(s, t, { x: 6.85, y: 1.85 + i * 0.85, w: 2.65, h: 0.7, fontSize: 12, color: C.text1, valign: "middle", objectName: "why text " + i });
    });
    bg(s, [{ text: "Cost: ", options: { bold: true, color: C.accent3 } }, { text: "the host must drive the loop correctly." }], { x: 6.2, y: 4.5, w: 3.3, h: 0.5, fontSize: 12, color: C.text1, valign: "top", objectName: "cost" });
    s.addNotes("This is the most important design decision. RaftCore never touches a socket, a file or the clock. Its inputs are the passage of time, an incoming message, or a new proposal. Its output is a Ready package that says what to store, what to send and what to apply. Because of this we could test Raft in a simulator with a fake network, replay any failure from its random seed, and enforce Raft's rule that data must be on disk before any message that depends on it leaves the node.");
  }

  // ================================================================ 8 Architecture + one thread
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Decision 2: one thread per node");
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y: 2.2, w: 1.7, h: 1.0, rectRadius: 0.08, fill: { color: C.accent5 }, line: { color: C.accent5, width: 0 }, objectName: "client box" });
    bg(s, [{ text: "ledger-cli", options: { bold: true, breakLine: true } }, { text: "signs transfers", options: { fontSize: 12 } }], { x: 0.5, y: 2.2, w: 1.7, h: 1.0, align: "center", valign: "middle", fontSize: 15, color: C.background1, objectName: "client text" });
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 3.0, y: 1.2, w: 3.7, h: 3.0, rectRadius: 0.1, fill: { color: C.background2 }, line: { color: C.accent1, width: 2 }, objectName: "node frame" });
    bg(s, "One node: one process, one event loop", { x: 3.15, y: 1.27, w: 3.4, h: 0.3, fontSize: 12, bold: true, color: C.accent1, objectName: "node label" });
    [["ClientService", "ledger API, retry, replies", C.accent1], ["RaftCore", "consensus, no I/O", C.text2], ["Log + snapshots", "durable storage", C.accent5], ["Ledger", "accounts, nonces, state hash", C.accent4]].forEach(([h, d, col], i) => {
      const y = 1.65 + i * 0.63;
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 3.2, y, w: 3.3, h: 0.54, rectRadius: 0.06, fill: { color: col }, line: { color: col, width: 0 }, objectName: h });
      bg(s, [{ text: h, options: { bold: true, fontSize: 13, breakLine: true } }, { text: d, options: { fontSize: 10 } }], { x: 3.3, y, w: 3.1, h: 0.54, valign: "middle", color: C.background1, objectName: h + " text" });
    });
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 7.5, y: 2.2, w: 2.0, h: 1.0, rectRadius: 0.08, fill: { color: C.text2 }, line: { color: C.text2, width: 0 }, objectName: "peers box" });
    bg(s, [{ text: "4 other nodes", options: { bold: true, breakLine: true } }, { text: "TCP, every pair", options: { fontSize: 12 } }], { x: 7.5, y: 2.2, w: 2.0, h: 1.0, align: "center", valign: "middle", fontSize: 15, color: C.background1, objectName: "peers text" });
    s.addShape(pres.shapes.LINE, { x: 2.2, y: 2.7, w: 0.8, h: 0, line: { color: C.accent5, width: 2.5, endArrowType: "triangle" }, objectName: "arrow client" });
    s.addShape(pres.shapes.LINE, { x: 6.7, y: 2.7, w: 0.8, h: 0, line: { color: C.text2, width: 2.5, beginArrowType: "triangle", endArrowType: "triangle" }, objectName: "arrow peers" });
    card(s, 0.5, 4.4, 4.4, 0.75, "why thread");
    bg(s, [{ text: "Why: ", options: { bold: true, color: C.accent1 } }, { text: "no locks inside consensus code, so far fewer races and much easier to reason about." }], { x: 0.65, y: 4.42, w: 4.15, h: 0.7, fontSize: 12, color: C.text1, valign: "middle", objectName: "why thread text" });
    card(s, 5.1, 4.4, 4.4, 0.75, "cost thread");
    bg(s, [{ text: "Cost: ", options: { bold: true, color: C.accent3 } }, { text: "one core per node, and anything slow on the loop (like a disk flush) delays everything. We met this later." }], { x: 5.25, y: 4.42, w: 4.15, h: 0.7, fontSize: 12, color: C.text1, valign: "middle", objectName: "cost thread text" });
    s.addNotes("Each node is one process with a single event-loop thread using epoll. That means consensus code needs no locks, which removes a whole class of race conditions. It is a deliberate trade: we accept a lower ceiling on speed in exchange for code that is easy to reason about. The cost shows up later in the talk, when we find that a slow disk flush on that one thread can delay heartbeats.");
  }

  // ================================================================ 9 Decision 3: ledger design
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Decision 3: a deterministic, signed ledger");
    const items = [
      ["bulb", C.accent1, "Deterministic rules", "No clock, no randomness in the apply path.", "Why: the same log must give the same balances on every node. We compare a hash of the state to prove it."],
      ["lock", C.accent3, "Sign our own bytes", "Signatures cover a fixed, hand-written encoding.", "Why: protobuf bytes can differ between versions. A signature has to cover exactly the same bytes everywhere."],
      ["key", C.accent4, "Nonce per account", "Each payment carries the account's next number.", "Why: a replayed or duplicated payment has an old number and is refused. Used only after the signature is checked."],
    ];
    items.forEach(([ic, col, h, sub, why], i) => {
      const x = 0.5 + i * 3.05;
      card(s, x, 1.35, 2.85, 3.6, "card " + h);
      dot(s, x + 0.25, 1.55, 0.65, I[ic], col, h);
      bg(s, h, { x: x + 0.25, y: 2.3, w: 2.4, h: 0.4, fontSize: 16, bold: true, color: C.text2, objectName: h + " title" });
      bg(s, sub, { x: x + 0.25, y: 2.75, w: 2.4, h: 0.7, fontSize: 13, bold: true, color: C.text1, valign: "top", objectName: h + " sub" });
      bg(s, why, { x: x + 0.25, y: 3.5, w: 2.4, h: 1.35, fontSize: 12, color: C.text1, valign: "top", objectName: h + " why" });
    });
    s.addNotes("Three decisions that make the ledger safe. Determinism: every node applies the same log, so the code that applies it must give the same answer every time. We prove it by comparing a hash of the whole state across nodes. Signatures: we do not sign protobuf bytes because protobuf encoding is not guaranteed to be identical across versions. We sign a fixed byte layout we define. Nonces: each account has a counter, and a payment must carry the next number, which stops replays and double spends.");
  }

  // ================================================================ 10 A payment step by step
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "How a payment flows");
    const steps = [
      ["Sign", "The client signs with its private key, which never leaves it."],
      ["Find the leader", "A follower says \"not me\" and points to the leader."],
      ["Replicate", "The leader appends the payment to its log and sends it to the followers."],
      ["Commit", "Once a majority has stored it on disk, it is committed."],
      ["Apply and reply", "Every node applies it in log order. The leader replies with the real result."],
    ];
    steps.forEach(([h, d], i) => {
      const x = 0.5 + i * 1.82;
      card(s, x, 1.4, 1.7, 2.75, "step " + h);
      numDot(s, x + 0.15, 1.55, 0.5, i + 1, C.accent1, "step " + (i + 1));
      bg(s, h, { x: x + 0.15, y: 2.2, w: 1.45, h: 0.55, fontSize: 14, bold: true, color: C.text2, valign: "middle", objectName: "step " + (i + 1) + " title" });
      bg(s, d, { x: x + 0.15, y: 2.8, w: 1.42, h: 1.3, fontSize: 12, color: C.text1, valign: "top", objectName: "step " + (i + 1) + " text" });
    });
    bg(s, [
      { text: "Why the leader replies last: ", options: { bold: true, color: C.accent1 } },
      { text: "\"OK\" is only sent after the payment is committed and applied, so an acknowledged payment is never at risk." },
    ], { x: 0.5, y: 4.4, w: 9.0, h: 0.65, fontSize: 14, color: C.text1, valign: "top", objectName: "why last" });
    s.addNotes("Walk through the five steps. The design choice to highlight: the leader answers only after the payment is applied. That is why a client that sees OK can trust it. If the leader crashes before answering, the client simply does not get an answer, and it retries, which is the next slide.");
  }

  // ================================================================ 11 Exactly once
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Why resending a payment is always safe");
    const flow = [
      ["Client times out", "It cannot tell if the payment happened.", C.accent5],
      ["Resend the same bytes", "Exactly the same signed payment, not a new one.", C.accent1],
      ["Leader looks it up", "Has this payment id already been decided?", C.text2],
    ];
    flow.forEach(([h, d, col], i) => {
      const x = 0.5 + i * 3.05;
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 1.4, w: 2.7, h: 1.25, rectRadius: 0.08, fill: { color: col }, line: { color: col, width: 0 }, objectName: "flow " + h });
      bg(s, [{ text: h, options: { bold: true, fontSize: 14, breakLine: true } }, { text: d, options: { fontSize: 11 } }], { x: x + 0.12, y: 1.4, w: 2.46, h: 1.25, valign: "middle", color: C.background1, objectName: "flow " + h + " text" });
      if (i < 2) arrow(s, x + 2.7, 2.02, x + 3.05, 2.02, C.accent5, "flow arrow " + i);
    });
    card(s, 0.5, 2.95, 4.4, 1.35, "answer yes");
    bg(s, [{ text: "Already decided", options: { bold: true, color: C.accent4, fontSize: 15, breakLine: true } }, { text: "Return the original result. Nothing new enters the log, so the money moves once." }], { x: 0.7, y: 3.0, w: 4.0, h: 1.25, fontSize: 12, color: C.text1, valign: "middle", objectName: "answer yes text" });
    card(s, 5.1, 2.95, 4.4, 1.35, "answer no");
    bg(s, [{ text: "Not decided yet", options: { bold: true, color: C.accent1, fontSize: 15, breakLine: true } }, { text: "Check it, add it to the log once, and reply when it is applied. A duplicate would fail the nonce check." }], { x: 5.3, y: 3.0, w: 4.0, h: 1.25, fontSize: 12, color: C.text1, valign: "middle", objectName: "answer no text" });
    bg(s, [
      { text: "Order of the checks matters: ", options: { bold: true, color: C.accent1 } },
      { text: "signature first, then nonce, so nobody can burn another account's nonces with forged payments." },
    ], { x: 0.5, y: 4.5, w: 9.0, h: 0.6, fontSize: 13, color: C.text1, valign: "top", objectName: "order note" });
    s.addNotes("This answers problem two, the lost reply. The client resends the identical signed bytes. The leader keeps an index of payment ids with their results. If the payment was already decided it gets the original result, so the money cannot move twice. If it was not, it goes through the normal path. Even if a duplicate somehow reached the log, the nonce check would reject it. We check the signature before using up a nonce so that a forged payment cannot waste someone else's nonce.");
  }

  // ================================================================ 12 Surviving failures
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "How the cluster survives failures");
    const f = [
      ["vote", C.accent1, "Leader crashes", "Followers time out at random moments, one asks for votes, a majority elects it."],
      ["shield", C.accent3, "Cut-off node returns", "Pre-vote: it must first prove it could win, so it cannot depose a healthy leader."],
      ["eye", C.accent6, "Reads must not be stale", "ReadIndex: the leader checks with a majority that it is still leader before answering."],
      ["copy", C.accent4, "Logs diverge", "Followers that disagree are repaired from the leader, which skips back quickly."],
      ["cam", C.accent2, "Node falls far behind", "Snapshots: send the whole state in chunks instead of replaying every payment."],
      ["lock", C.accent5, "Network splits", "Only the side with a majority can commit. The small side can never move money."],
    ];
    f.forEach(([ic, col, h, d], i) => {
      const x = 0.5 + (i % 3) * 3.05, y = 1.3 + Math.floor(i / 3) * 1.9;
      card(s, x, y, 2.85, 1.75, "card " + h);
      dot(s, x + 0.2, y + 0.18, 0.5, I[ic], col, h);
      bg(s, h, { x: x + 0.82, y: y + 0.18, w: 1.95, h: 0.5, fontSize: 14, bold: true, color: C.text2, valign: "middle", objectName: h + " title" });
      bg(s, d, { x: x + 0.2, y: y + 0.82, w: 2.5, h: 0.88, fontSize: 11, color: C.text1, valign: "top", objectName: h + " text" });
    });
    s.addNotes("Each card is a failure and the mechanism that handles it. Everything here was implemented from scratch rather than taken from a library. Pre-vote and ReadIndex come from Ongaro's thesis. The split-network card is the heart of the quorum idea: only a majority side can commit.");
  }

  // ================================================================ 13 Durability
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Staying durable after a crash");
    const pts = [
      ["Write-ahead log", "Every entry is appended to a log file with a checksum before it counts. After a crash, a half-written last record is detected and cut off.", C.accent1],
      ["Group commit", "Payments that arrive together share one disk flush. Durability stays, but the cost is paid once per batch instead of once per payment.", C.accent2],
      ["Atomic metadata", "The current term and vote are written to a temporary file, flushed, then renamed, so a crash leaves the old or the new value, never a mix.", C.accent5],
      ["Snapshots", "Periodically the whole ledger is saved. Restart loads the snapshot and replays only what came after it. Two are kept in case one is damaged.", C.accent4],
    ];
    pts.forEach(([h, d, col], i) => {
      const x = 0.5 + (i % 2) * 4.6, y = 1.3 + Math.floor(i / 2) * 1.85;
      card(s, x, y, 4.4, 1.7, "card " + h);
      numDot(s, x + 0.2, y + 0.2, 0.45, i + 1, col, "card " + (i + 1));
      bg(s, h, { x: x + 0.8, y: y + 0.2, w: 3.4, h: 0.45, fontSize: 16, bold: true, color: C.text2, valign: "middle", objectName: h + " title" });
      bg(s, d, { x: x + 0.2, y: y + 0.78, w: 4.0, h: 0.88, fontSize: 12, color: C.text1, valign: "top", objectName: h + " text" });
    });
    bg(s, "On restart a node loads its newest valid snapshot, replays its log, and rejoins as a follower. It learns what is committed from the leader.", { x: 0.5, y: 5.0, w: 8.5, h: 0.3, fontSize: 11, italic: true, color: C.accent5, objectName: "restart note" });
    s.addNotes("This answers problem one, the crash. The write-ahead log is the durable record. Group commit is the key performance idea: a disk flush is expensive, so everything that arrives in the same moment shares one. Snapshots keep restarts short, because without them a node would have to replay its entire history.");
  }

  // ================================================================ 14 How we know it works
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "How we know it works");
    const layers = [
      ["Unit tests", "Each part alone: framing, crypto, ledger rules, log storage.", C.accent5, 8.6],
      ["Raft simulator", "Five Rafts, fake network, random drops, delays, crashes and partitions. Raft's safety rules are checked at every step.", C.accent1, 7.6],
      ["Real-process tests", "The important scenarios again on real nodes and real TCP.", C.accent4, 6.6],
      ["Chaos + history checker", "Random kills and splits under load. Every acknowledged payment must be in the ledger exactly once.", C.accent6, 5.6],
      ["Planted bugs", "We broke the code on purpose. Each bug must be caught by a test, which proves the tests can fail.", C.accent3, 4.6],
    ];
    layers.forEach(([h, d, col, w], i) => {
      const y = 1.3 + i * 0.75, x = 0.5 + (8.6 - w) / 2;
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y, w: 8.6, h: 0.65, rectRadius: 0.06, fill: { color: C.background2 }, line: { color: C.background2, width: 0 }, objectName: "layer bg " + h });
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y, w: 2.3, h: 0.65, rectRadius: 0.06, fill: { color: col }, line: { color: col, width: 0 }, objectName: "layer tag " + h });
      bg(s, h, { x: 0.6, y, w: 2.1, h: 0.65, fontSize: 13, bold: true, color: C.background1, valign: "middle", objectName: "layer title " + h });
      bg(s, d, { x: 2.95, y, w: 6.05, h: 0.65, fontSize: 11, color: C.text1, valign: "middle", objectName: "layer text " + h });
    });
    bg(s, "From small and fast at the top to realistic and slow at the bottom.", { x: 0.5, y: 5.05, w: 8.5, h: 0.3, fontSize: 11, italic: true, color: C.accent5, objectName: "layers note" });
    s.addNotes("We tested in layers. The simulator is the most powerful because it runs thousands of random failure schedules and can replay any one of them. The history checker is Jepsen-style: it records everything clients were told and later checks it against the real ledger. The planted-bugs idea is mutation testing: if we deliberately break something and no test fails, that test suite has a gap. We found a few gaps this way and fixed them.");
  }

  // ================================================================ 15 Live demo
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Live demo");
    const poster = "image/png;base64," + fs.readFileSync(__dirname + "/video/poster.png").toString("base64");
    s.addMedia({ type: "video", path: VIDEO, cover: poster, x: 0.5, y: 1.3, w: 6.3, h: 3.54, objectName: "Demo video" });
    const items = [
      ["Using the ledger", "start five nodes, send payments"],
      ["Double spend", "same payment number sent to two nodes"],
      ["Leader failure", "kill the leader under load"],
      ["Partition", "split the network, then heal it"],
    ];
    items.forEach(([h, d], i) => {
      const y = 1.3 + i * 0.9;
      numDot(s, 7.1, y, 0.4, i + 1, C.accent1, "demo " + (i + 1));
      bg(s, h, { x: 7.65, y: y - 0.02, w: 1.9, h: 0.3, fontSize: 14, bold: true, color: C.text2, objectName: "demo title " + i });
      bg(s, d, { x: 7.65, y: y + 0.3, w: 1.9, h: 0.5, fontSize: 11, color: C.text1, valign: "top", objectName: "demo text " + i });
    });
    s.addNotes("Play the video. It is silent with captions, so talk over it; the narration script is in demo_narration.md. Everything in it is real output from the real system: a five-node cluster started from the command line, then the three demo scripts, each of which checks its own claims. If the video does not play from the slide, open QuorumPay_demo.mp4 from the same folder.");
  }

  // ================================================================ 16 Lessons
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "What building it taught us");
    const L = [
      ["hdd", C.accent2, "Batch the disk flush", "Group commit is what makes real durability affordable. Flushing per payment was far slower."],
      ["cam", C.accent4, "Snapshots shorten recovery", "Loading a snapshot beats replaying history, and the gap grows as the log grows."],
      ["shield", C.accent1, "Pre-vote calms rejoining nodes", "Without it, one node returning from isolation forced an election every time we tried."],
      ["search", C.accent3, "Measure, do not guess", "We blamed a busy laptop for rare slow failovers. Logs showed the real cause: a disk flush blocking the single event loop."],
    ];
    L.forEach(([ic, col, h, d], i) => {
      const x = 0.5 + (i % 2) * 4.6, y = 1.3 + Math.floor(i / 2) * 1.85;
      card(s, x, y, 4.4, 1.7, "card " + h);
      dot(s, x + 0.2, y + 0.2, 0.55, I[ic], col, h);
      bg(s, h, { x: x + 0.9, y: y + 0.2, w: 3.35, h: 0.55, fontSize: 15, bold: true, color: C.text2, valign: "middle", objectName: h + " title" });
      bg(s, d, { x: x + 0.2, y: y + 0.88, w: 4.0, h: 0.78, fontSize: 12, color: C.text1, valign: "top", objectName: h + " text" });
    });
    bg(s, "We measured each of these; the numbers are in the report and docs/benchmarks.md.", { x: 0.5, y: 5.0, w: 8.5, h: 0.3, fontSize: 11, italic: true, color: C.accent5, objectName: "numbers note" });
    s.addNotes("This is the benchmark story told without the table of numbers. The first three lessons confirmed design decisions: group commit, snapshots, pre-vote. The fourth was a correction. A few failovers took seconds and I first assumed the laptop was busy. A separate probe showed the machine was fine, and extra log events showed nodes spending a long time saving state to disk on the one event-loop thread. Putting the data on RAM made the slow cases disappear, which confirmed it. If asked for numbers they are in the report and in docs/benchmarks.md: group commit was several times faster than flushing per payment, snapshots made restart about an order of magnitude faster, and failover took roughly a third of a second.");
  }

  // ================================================================ 17 Limits + next
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    title(s, "Limits and next steps");
    card(s, 0.5, 1.35, 4.4, 3.4, "limits card");
    bg(s, "Known limits", { x: 0.75, y: 1.5, w: 3.9, h: 0.35, fontSize: 18, bold: true, color: C.accent3, objectName: "limits header" });
    bg(s, [
      { text: "The disk flush runs on the event loop, so a slow disk can delay heartbeats", options: { bullet: true, breakLine: true } },
      { text: "A cut-off leader does not step down on its own (safe, but stale)", options: { bullet: true, breakLine: true } },
      { text: "Fixed set of five nodes", options: { bullet: true, breakLine: true } },
      { text: "Nodes trust each other: no Byzantine tolerance, no TLS", options: { bullet: true, breakLine: true } },
      { text: "Tested on one machine and one disk", options: { bullet: true } },
    ], { x: 0.75, y: 1.95, w: 3.95, h: 2.7, fontSize: 14, color: C.text1, valign: "top", paraSpaceAfter: 8, objectName: "limits list" });
    card(s, 5.1, 1.35, 4.4, 3.4, "next card");
    bg(s, "What we would do next", { x: 5.35, y: 1.5, w: 3.9, h: 0.35, fontSize: 18, bold: true, color: C.accent4, objectName: "next header" });
    bg(s, [
      { text: "Move disk flushes off the event loop", options: { bullet: true, breakLine: true } },
      { text: "Check-quorum and lease-based reads", options: { bullet: true, breakLine: true } },
      { text: "Add and remove nodes at runtime", options: { bullet: true, breakLine: true } },
      { text: "Pipelined client connections", options: { bullet: true, breakLine: true } },
      { text: "Run on separate machines and disks", options: { bullet: true } },
    ], { x: 5.35, y: 1.95, w: 3.95, h: 2.7, fontSize: 14, color: C.text1, valign: "top", paraSpaceAfter: 8, objectName: "next list" });
    s.addNotes("Be upfront about the limits. Each one is a documented design choice or a known consequence, not a surprise. The first one is the real engineering fix the measurements pointed to. The rest are standard Raft extensions we deliberately left out to keep the project finishable.");
  }

  // ================================================================ 18 Thanks
  {
    const s = pres.addSlide({ masterName: "DARK" });
    bg(s, "Questions?", { x: 0.6, y: 1.5, w: 6, h: 1.0, fontFace: "Cambria", fontSize: 50, bold: true, color: C.background1, objectName: "Closing title" });
    bg(s, "QuorumPay: payments that are never lost and never applied twice, even when machines fail.", { x: 0.6, y: 2.6, w: 5.6, h: 1.0, fontSize: 18, color: C.background2, valign: "top", objectName: "Closing line" });
    bg(s, "Replicated  ·  Verified  ·  Recoverable", { x: 0.6, y: 4.0, w: 5.6, h: 0.4, fontSize: 16, bold: true, color: C.accent2, objectName: "Closing words" });
    meshDots(s, 8.0, 2.8, 1.1, 0.22, "closing", C.accent5);
    s.addNotes("Close with the three words: the data is replicated, the behaviour is verified by several layers of tests, and the system is recoverable after crashes. Then take questions.");
  }

  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log("wrote", OUT);
})().catch((e) => { console.error(e); process.exit(1); });
