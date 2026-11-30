#!/usr/bin/env node
/**
 * Spacious HLD / LLD Excalidraw for Strivon architecture roadmap.
 * Run: node docs/design/_gen-architecture-roadmap.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "output/execution-plans/_pipeline/60-arch-compact.json");
const OUT = path.join(__dirname, "strivon-architecture-roadmap.excalidraw");

const C = {
  bg: "#f8f6f1",
  white: "#ffffff",
  line: "#e3dbce",
  text: "#26231e",
  muted: "#766d60",
  secondary: "#554e43",
  copper: "#bc4724",
  copperSoft: "#f3e0d8",
  goFill: "#d8f3dc",
  goStroke: "#1a7f37",
  holdFill: "#fff3cd",
  holdStroke: "#9a6700",
  cutFill: "#fde8e8",
  cutStroke: "#c9262f",
  blueFill: "#e8f1fb",
  blueStroke: "#0969da",
  layerFill: "#f4efe6",
};

const items = JSON.parse(fs.readFileSync(DATA, "utf8"));
if (!Array.isArray(items) || items.length !== 60) {
  throw new Error(`Expected 60 items, got ${items?.length}`);
}

let seq = 1;
const now = Date.now();
const elements = [];

const nid = (p = "e") => `${p}_${seq++}`;

function base(extra) {
  return {
    angle: 0,
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: seq * 13 + 7,
    versionNonce: seq * 17 + 3,
    isDeleted: false,
    boundElements: [],
    updated: now,
    link: null,
    locked: false,
    ...extra,
  };
}

function add(el) {
  elements.push(el);
  return el;
}

function frame(name, x, y, w, h) {
  return add(
    base({
      id: nid("frame"),
      type: "frame",
      x,
      y,
      width: w,
      height: h,
      strokeColor: C.muted,
      backgroundColor: "transparent",
      strokeWidth: 2,
      name,
    }),
  );
}

function rect(x, y, w, h, opts = {}) {
  return add(
    base({
      id: nid("r"),
      type: "rectangle",
      x,
      y,
      width: w,
      height: h,
      strokeColor: opts.stroke ?? C.line,
      backgroundColor: opts.fill ?? C.white,
      strokeWidth: opts.strokeWidth ?? 2,
      strokeStyle: opts.dashed ? "dashed" : "solid",
      roundness: { type: 3 },
      frameId: opts.frameId ?? null,
    }),
  );
}

function text(x, y, w, h, content, opts = {}) {
  const fontSize = opts.fontSize ?? 18;
  return add(
    base({
      id: nid("t"),
      type: "text",
      x,
      y,
      width: w,
      height: h,
      strokeColor: opts.color ?? C.text,
      backgroundColor: "transparent",
      strokeWidth: 1,
      fontSize,
      fontFamily: 3,
      text: content,
      originalText: content,
      textAlign: opts.align ?? "left",
      verticalAlign: opts.valign ?? "top",
      containerId: null,
      autoResize: false,
      lineHeight: 1.25,
      frameId: opts.frameId ?? null,
    }),
  );
}

function arrow(x, y, points, opts = {}) {
  return add(
    base({
      id: nid("a"),
      type: "arrow",
      x,
      y,
      width: Math.abs(points.at(-1)[0]),
      height: Math.abs(points.at(-1)[1]),
      strokeColor: opts.stroke ?? C.copper,
      backgroundColor: "transparent",
      strokeWidth: opts.strokeWidth ?? 2,
      strokeStyle: opts.dashed ? "dashed" : "solid",
      roundness: { type: 2 },
      points,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
      frameId: opts.frameId ?? null,
    }),
  );
}

function box(x, y, w, h, title, subtitle, style, frameId) {
  const fill =
    style === "go"
      ? C.goFill
      : style === "hold"
        ? C.holdFill
        : style === "cut"
          ? C.cutFill
          : style === "dead"
            ? C.cutFill
            : style === "layer"
              ? C.layerFill
              : style === "accent"
                ? C.copperSoft
                : style === "blue"
                  ? C.blueFill
                  : C.white;
  const stroke =
    style === "go"
      ? C.goStroke
      : style === "hold"
        ? C.holdStroke
        : style === "cut" || style === "dead"
          ? C.cutStroke
          : style === "accent"
            ? C.copper
            : style === "blue"
              ? C.blueStroke
              : C.line;
  rect(x, y, w, h, {
    fill,
    stroke,
    dashed: style === "hold" || style === "ghost",
    frameId,
    strokeWidth: style === "dead" ? 3 : 2,
  });
  text(x + 16, y + 16, w - 32, 28, title, {
    fontSize: 20,
    color: C.text,
    frameId,
  });
  if (subtitle) {
    text(x + 16, y + 48, w - 32, h - 64, subtitle, {
      fontSize: 15,
      color: C.secondary,
      frameId,
    });
  }
}

function hArrow(x1, y, x2, frameId, opts = {}) {
  arrow(x1, y, [[0, 0], [x2 - x1, 0]], { frameId, ...opts });
}

function titleBlock(fx, fy, frameId, title, subtitle) {
  text(fx + 40, fy + 36, 1400, 40, title, {
    fontSize: 36,
    color: C.text,
    frameId,
  });
  text(fx + 40, fy + 84, 1800, 40, subtitle, {
    fontSize: 18,
    color: C.secondary,
    frameId,
  });
}

// ─── Frame 00 Legend ───────────────────────────────────────────
{
  const fx = 0;
  const fy = 0;
  const fw = 2200;
  const fh = 520;
  const f = frame("00 Legend & how to read", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "Strivon architecture roadmap",
    "HLD = system layers. LLD = internals of one path. Cream/copper brand. GO ships · HOLD later · CUT never (PoC).",
  );
  const legend = [
    ["GO", "Ship in PoC", "go"],
    ["HOLD", "Later / dashed", "hold"],
    ["CUT", "Out of PoC", "cut"],
    ["Dead today", "Broken seam", "dead"],
    ["External", "GitHub / proxy", "blue"],
  ];
  legend.forEach((row, i) => {
    const x = fx + 40 + i * 400;
    box(x, fy + 180, 340, 100, row[0], row[1], row[2], fid);
  });
  box(
    fx + 40,
    fy + 320,
    2120,
    140,
    "Reading order",
    "01 Current HLD → 02 Final HLD → 03 Onboarding UX → 04–07 LLDs (webhook, review, admin, trust) → 08 Roadmap swimlanes (all 60 by layer, readable cards).",
    "accent",
    fid,
  );
}

// ─── Frame 01 Current HLD ──────────────────────────────────────
{
  const fx = 0;
  const fy = 600;
  const fw = 2800;
  const fh = 1600;
  const f = frame("01 HLD — Current architecture (as-is)", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "HLD · Current (honest)",
    "Marketing promises a live reviewer. Runtime accepts webhooks and drops them. Worker starts and waits forever.",
  );

  // Layer bands
  const layers = [
    { name: "Operator / GitHub", y: 200 },
    { name: "Edge (HTTP)", y: 480 },
    { name: "Async / Worker", y: 780 },
    { name: "Domain / Agent", y: 1080 },
    { name: "Data / Secrets", y: 1340 },
  ];
  layers.forEach((L) => {
    rect(fx + 40, fy + L.y, 2720, 240, {
      fill: C.layerFill,
      stroke: C.line,
      frameId: fid,
    });
    text(fx + 56, fy + L.y + 16, 400, 28, L.name, {
      fontSize: 16,
      color: C.muted,
      frameId: fid,
    });
  });

  // Operator row
  box(fx + 80, fy + 240, 320, 140, "Operator", "Compose up\nopens site quickstart", "accent", fid);
  box(fx + 480, fy + 240, 320, 140, "GitHub App", "PR events + comments", "blue", fid);
  box(fx + 880, fy + 240, 320, 140, "Marketing site", "Claims /review /describe\n/ask /cancel /triage", "cut", fid);

  hArrow(fx + 400, fy + 310, fx + 480, fid);
  hArrow(fx + 800, fy + 310, fx + 880, fid, { stroke: C.cutStroke, dashed: true });

  // Edge
  box(fx + 80, fy + 520, 360, 160, "POST /webhooks", "HMAC verify\ndispatchWebhook", "blue", fid);
  box(fx + 520, fy + 520, 420, 160, "202 Accepted", "THEN DROP payload\nno delivery UPSERT\nno enqueue", "dead", fid);
  box(fx + 1020, fy + 520, 320, 160, "/health /ready", "Alive only\nno admin UI", "", fid);
  box(fx + 1420, fy + 520, 420, 160, "Missing .env.example", "Site says cp .env.example\nfile does not exist", "cut", fid);

  hArrow(fx + 440, fy + 600, fx + 520, fid);
  hArrow(fx + 940, fy + 600, fx + 1020, fid);

  // Worker
  box(fx + 80, fy + 820, 400, 160, "ROLE=worker", "openWorkQueue\nboss.start()", "", fid);
  box(fx + 560, fy + 820, 480, 160, "IDLE FOREVER", "boss.work registrations = 0\nstayAliveUntilStop", "dead", fid);
  box(fx + 1120, fy + 820, 400, 160, "pg-boss + Postgres", "Queue exists\nnothing consumes", "hold", fid);

  hArrow(fx + 480, fy + 900, fx + 560, fid, { stroke: C.cutStroke });
  hArrow(fx + 1040, fy + 900, fx + 1120, fid, { dashed: true });

  // Domain
  box(fx + 80, fy + 1120, 360, 160, "review / describe / ask", "Executors + prompts exist", "", fid);
  box(fx + 520, fy + 1120, 420, 160, "openPiSession", "Built — callers outside\ntests: NONE", "dead", fid);
  box(fx + 1020, fy + 1120, 420, 160, "Specialist prompts", "correctness/security/…\nunwired", "hold", fid);
  box(fx + 1520, fy + 1120, 400, 160, "Slash /cancel", "On website\nnot in SlashCommandName", "cut", fid);

  hArrow(fx + 440, fy + 1200, fx + 520, fid, { stroke: C.cutStroke });

  // Data
  box(fx + 80, fy + 1380, 360, 140, "Host .env", "GitHub PEM + model keys\ngitignored", "accent", fid);
  box(fx + 520, fy + 1380, 400, 140, "Postgres volume", "pra-postgres\nwork tables partial", "", fid);
  box(fx + 1000, fy + 1380, 420, 140, "Leases + ask quota", "In-memory Maps\nlost on restart", "dead", fid);
  box(fx + 1500, fy + 1380, 420, 140, "No admin shell", "Design only\nExcalidraw frames", "hold", fid);
}

// ─── Frame 02 Final HLD ────────────────────────────────────────
{
  const fx = 0;
  const fy = 2400;
  const fw = 3000;
  const fh = 1800;
  const f = frame("02 HLD — Final target architecture", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "HLD · Final target (GO solid · HOLD dashed)",
    "Self-host purity: your App, your keys, your VM. Coolify install feel — not a second Coolify control plane.",
  );

  const bands = [
    { name: "1 · Operator experience", y: 180 },
    { name: "2 · Edge & intake", y: 480 },
    { name: "3 · Work plane", y: 780 },
    { name: "4 · Intelligence", y: 1100 },
    { name: "5 · Persistence & trust", y: 1440 },
  ];
  bands.forEach((B) => {
    rect(fx + 40, fy + B.y, 2920, 260, {
      fill: C.layerFill,
      stroke: C.line,
      frameId: fid,
    });
    text(fx + 56, fy + B.y + 12, 500, 28, B.name, {
      fontSize: 16,
      color: C.muted,
      frameId: fid,
    });
  });

  // Band 1
  box(fx + 80, fy + 220, 300, 160, "install.sh", "Compose up\nprints clickable URL", "go", fid);
  box(fx + 440, fy + 220, 320, 160, "Create admin", "First open → admin\nsession cookie", "go", fid);
  box(fx + 820, fy + 220, 400, 160, "Wizard", "Admin → GitHub → Keys\nTest ping → Done", "go", fid);
  box(fx + 1280, fy + 220, 360, 160, "Admin shell", "Dashboard · PRs\nSettings (cream/owl)", "go", fid);
  box(fx + 1700, fy + 220, 340, 160, "Reverse proxy", "Coolify/Caddy/CF\nTLS external only", "blue", fid);
  box(fx + 2100, fy + 220, 360, 160, "Docs / cheat sheet", "URL→keys narrative\n/review /describe /ask /help", "go", fid);

  for (const [a, b] of [
    [380, 440],
    [760, 820],
    [1220, 1280],
    [1640, 1700],
    [2040, 2100],
  ]) {
    hArrow(fx + a, fy + 300, fx + b, fid);
  }

  // Band 2
  box(fx + 80, fy + 520, 340, 160, "GitHub webhooks", "PR opened / sync\nissue_comment", "blue", fid);
  box(fx + 480, fy + 520, 380, 160, "acceptWebhook", "HMAC + delivery_id\nUPSERT durable dedupe", "go", fid);
  box(fx + 920, fy + 520, 400, 160, "Fork hold", "Foreign forks wait\nmaintainer allow", "go", fid);
  box(fx + 1380, fy + 520, 400, 160, "Map → WorkItem", "review | describe | ask\n(triage/verify hidden)", "go", fid);
  box(fx + 1840, fy + 520, 420, 160, "insertWorkAndEnqueue", "SQL work_item\n+ boss.send pra.*", "go", fid);
  box(fx + 2320, fy + 520, 360, 160, "Auto on open", "cadence once default\nsync opt-in", "go", fid);

  for (const [a, b] of [
    [420, 480],
    [860, 920],
    [1320, 1380],
    [1780, 1840],
    [2260, 2320],
  ]) {
    hArrow(fx + a, fy + 600, fx + b, fid);
  }

  // Band 3
  box(fx + 80, fy + 840, 360, 160, "Worker", "boss.work × queues\nclaim → run → complete", "go", fid);
  box(fx + 500, fy + 840, 360, 160, "pra.review", "1-specialist PoC\npath budget + AGENTS", "go", fid);
  box(fx + 920, fy + 840, 320, 160, "pra.describe", "openPiSession\nmergeManagedBlock", "go", fid);
  box(fx + 1300, fy + 840, 320, 160, "pra.ask", "fence + read/search\nquota in Postgres", "go", fid);
  box(fx + 1680, fy + 840, 360, 160, "Write fence", "actor_lease epoch\nmulti-worker safe", "go", fid);
  box(fx + 2100, fy + 840, 380, 160, "Publish to GitHub", "inline + summary\ncheck never gates", "go", fid);
  box(fx + 2540, fy + 840, 340, 160, "Multi-specialist", "judge later\nafter trust", "hold", fid);

  for (const [a, b] of [
    [440, 500],
    [860, 920],
    [1240, 1300],
    [1620, 1680],
    [2040, 2100],
    [2480, 2540],
  ]) {
    hArrow(fx + a, fy + 920, fx + b, fid, {
      dashed: b === 2540,
      stroke: b === 2540 ? C.holdStroke : C.copper,
    });
  }

  // Band 4
  box(fx + 80, fy + 1160, 340, 160, "openPiSession", "Model from catalog\nOpenAI/Anthropic/Google/Custom", "go", fid);
  box(fx + 480, fy + 1160, 340, 160, "Trusted context", "AGENTS.md @ base\nFixes #N tickets", "go", fid);
  box(fx + 880, fy + 1160, 360, 160, "Untrusted fence", "PR body/comments\nas data only", "go", fid);
  box(fx + 1300, fy + 1160, 340, 160, "Path budget", "maxPaths + Partial\nnote — no silent drop", "go", fid);
  box(fx + 1700, fy + 1160, 340, 160, "Thin CLI", "pra review <PR URL>\nsame executors", "go", fid);
  box(fx + 2100, fy + 1160, 340, 160, "```suggestion", "After findings trust", "hold", fid);
  box(fx + 2500, fy + 1160, 340, 160, "CI logs in prompt", "After quality + redact", "hold", fid);

  // Band 5
  box(fx + 80, fy + 1500, 320, 140, "Postgres", "work_item · delivery\nlease · quota · events", "go", fid);
  box(fx + 460, fy + 1500, 320, 140, "Host secrets", "FEATURE_* + keys\non this VM only", "go", fid);
  box(fx + 840, fy + 1500, 360, 140, ".strivon.toml", "auto.* allowlist\nhost-only denylist", "go", fid);
  box(fx + 1260, fy + 1500, 320, 140, "backup.sh", "env + models + dump", "go", fid);
  box(fx + 1640, fy + 1500, 320, 140, "review_event KPIs", "Dashboard survives restart", "go", fid);
  box(fx + 2020, fy + 1500, 320, 140, "Invite / Pause", "Post console", "hold", fid);
  box(fx + 2400, fy + 1500, 400, 140, "CUT forever (PoC)", "TLS · health · restart\nSlack · OTel · multi-SCM\nlabels · i18n · triage UI", "cut", fid);
}

// ─── Frame 03 Onboarding UX ────────────────────────────────────
{
  const fx = 0;
  const fy = 4400;
  const fw = 3200;
  const fh = 1400;
  const f = frame("03 UX — New onboarding (Coolify energy)", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "Onboarding · screen flow",
    "Admin → GitHub → Keys → Done. Not domain-first. HTTPS lives on your proxy.",
  );

  const screens = [
    ["1 · Terminal", "curl | bash / compose\nprints\nhttp://127.0.0.1:7224/", "go"],
    ["2 · Create admin", "Email + password\nfirst open only\nowl chrome", "go"],
    ["3 · GitHub App", "App ID · PEM\nWebhook secret\nCopy webhook URL", "go"],
    ["4 · Model keys", "OpenAI / Anthropic\nGoogle / Custom\nTest connection", "go"],
    ["5 · Done", "Primary model\nOpen dashboard\nKeys stay on this VM", "accent"],
    ["6 · Dashboard", "Sample KPIs → live\nPR list deep links\nSettings stubs", "go"],
  ];
  screens.forEach((s, i) => {
    const x = fx + 60 + i * 520;
    // phone-ish panel
    rect(x, fy + 200, 460, 720, {
      fill: C.white,
      stroke: C.copper,
      frameId: fid,
      strokeWidth: 3,
    });
    rect(x + 20, fy + 220, 420, 56, {
      fill: C.copperSoft,
      stroke: C.copper,
      frameId: fid,
    });
    text(x + 36, fy + 234, 380, 36, s[0], {
      fontSize: 22,
      color: C.copper,
      frameId: fid,
    });
    box(x + 30, fy + 320, 400, 280, "Content", s[1], s[2], fid);
    box(
      x + 30,
      fy + 640,
      400,
      120,
      i < 5 ? "Primary CTA" : "Nav",
      i < 5 ? "Continue →" : "Dashboard · PRs · Settings",
      "accent",
      fid,
    );
    if (i < screens.length - 1) {
      hArrow(x + 460, fy + 520, x + 520, fid);
    }
  });

  text(
    fx + 60,
    fy + 980,
    3000,
    80,
    "Outside wizard: PUBLIC_BASE_URL tip for proxy · backup.sh on host · no Instance health · no invite · no TLS ACME in product.",
    { fontSize: 18, color: C.secondary, frameId: fid },
  );
}

// ─── Frame 04 LLD Webhook ──────────────────────────────────────
{
  const fx = 0;
  const fy = 6000;
  const fw = 2800;
  const fh = 1500;
  const f = frame("04 LLD — Webhook → queue → worker", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "LLD · Intake & work plane (items 16 · 17 · 27 · 41 · 54)",
    "Sequence from GitHub ping to claimed job. Stub smoke CI must prove this path.",
  );

  // Columns: GitHub | Web process | Postgres | Worker
  const cols = [
    ["GitHub", 80],
    ["Web process", 700],
    ["Postgres / pg-boss", 1400],
    ["Worker process", 2100],
  ];
  cols.forEach(([name, x]) => {
    rect(fx + x, fy + 180, 560, 1180, {
      fill: C.layerFill,
      stroke: C.line,
      frameId: fid,
    });
    text(fx + x + 20, fy + 200, 500, 32, name, {
      fontSize: 22,
      color: C.copper,
      frameId: fid,
    });
  });

  box(fx + 120, fy + 280, 480, 120, "pull_request / comment", "X-Hub-Signature-256\nX-GitHub-Delivery", "blue", fid);
  box(fx + 740, fy + 280, 480, 120, "1. verify HMAC", "reject bad sig", "go", fid);
  box(fx + 740, fy + 440, 480, 120, "2. dispatchWebhook", "parse event shape", "go", fid);
  box(fx + 740, fy + 600, 480, 120, "3. fork hold gate", "shouldStartReviewOnOpen", "go", fid);
  box(fx + 740, fy + 760, 480, 120, "4. map WorkKind", "review|describe|ask", "go", fid);
  box(fx + 740, fy + 920, 480, 120, "5. insertWorkAndEnqueue", "tx: insert + boss.send", "go", fid);
  box(fx + 740, fy + 1080, 480, 120, "6. 202 Accepted", "means SAVED", "go", fid);

  box(fx + 1440, fy + 280, 480, 120, "webhook_delivery", "delivery_id PK dedupe", "go", fid);
  box(fx + 1440, fy + 480, 480, 120, "work_item", "kind · payload · state", "go", fid);
  box(fx + 1440, fy + 680, 480, 120, "pg-boss job", "pra.review|describe|ask", "go", fid);
  box(fx + 1440, fy + 880, 480, 120, "last_reviewed_head", "cadence once / restart", "go", fid);
  box(fx + 1440, fy + 1080, 480, 120, "actor_lease", "write fence epochs", "go", fid);

  box(fx + 2140, fy + 280, 480, 120, "boss.work handlers", "5 queues registered", "go", fid);
  box(fx + 2140, fy + 480, 480, 120, "claimQueuedWork", "workerId + running", "go", fid);
  box(fx + 2140, fy + 680, 480, 140, "run executor", "review / describe / ask\n(triage|verify silent)", "go", fid);
  box(fx + 2140, fy + 880, 480, 120, "complete / fail / retry", "budget 3", "go", fid);
  box(fx + 2140, fy + 1080, 480, 120, "SIGTERM drain", "no orphan running", "go", fid);

  // cross arrows
  hArrow(fx + 600, fy + 340, fx + 740, fid);
  hArrow(fx + 1220, fy + 340, fx + 1440, fid);
  hArrow(fx + 1220, fy + 980, fx + 1440, fid);
  hArrow(fx + 1920, fy + 740, fx + 2140, fid);
}

// ─── Frame 05 LLD Review ───────────────────────────────────────
{
  const fx = 0;
  const fy = 7700;
  const fw = 2800;
  const fh = 1500;
  const f = frame("05 LLD — Review / describe / ask", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "LLD · Intelligence path (items 18–20 · 29–31 · 42 · 57)",
    "1-specialist PoC first. Multi-specialist→judge is HOLD until findings are trusted.",
  );

  box(fx + 80, fy + 220, 400, 160, "pra.review job", "owner/repo/number\nheadSha · clone", "go", fid);
  box(fx + 560, fy + 220, 400, 160, "Context pack", "AGENTS.md @ base\nFixes #N (≤3)\npath budget N files", "go", fid);
  box(fx + 1040, fy + 220, 400, 160, "Fence", "PR body/comments in\n<untrusted_…> blocks", "go", fid);
  box(fx + 1520, fy + 220, 400, 160, "openPiSession", "1 specialist prompt\nadmitSpecialistExecute", "go", fid);
  box(fx + 2000, fy + 220, 400, 160, "Parse findings", "path / line / body\nseverity", "go", fid);

  for (let i = 0; i < 4; i++) {
    const x1 = fx + 480 + i * 480;
    hArrow(x1, fy + 300, x1 + 80, fid);
  }

  box(fx + 80, fy + 480, 520, 180, "Publish", "inline (changed lines)\nsummary comment\ncheck conclusion (never gates)", "go", fid);
  box(fx + 680, fy + 480, 520, 180, "/describe", "descriptionPrompt + diff\nmergeManagedBlock\ntitleRewrite opt-in", "go", fid);
  box(fx + 1280, fy + 480, 520, 180, "/ask", "fenceQuestion\nread/search tools only\nquota + idempotent publish", "go", fid);
  box(fx + 1880, fy + 480, 520, 180, "HOLD later", "2–4 specialists + judge\n```suggestion fences\nCI failure logs in prompt", "hold", fid);

  // detail strip
  box(
    fx + 80,
    fy + 760,
    2320,
    200,
    "Partial coverage honesty",
    "If files > maxPaths → specialist sees coveredPaths only AND summary appends Partial review. Not covered: … — never silent-drop (29). Huge single files still a known limit (no byte cap in PoC).",
    "accent",
    fid,
  );

  box(
    fx + 80,
    fy + 1020,
    1120,
    200,
    "Same brain CLI",
    "npx pra review|describe|ask <PR URL>\ncalls the same executors as worker.\nNo second auth fork — App/token env only.",
    "go",
    fid,
  );
  box(
    fx + 1280,
    fy + 1020,
    1120,
    200,
    "Stub smoke (54)",
    "Webhook fixture → enqueue → worker → fake model →\nOctokit recorder has summary comment.\nCI fails if any stage skips.",
    "go",
    fid,
  );
}

// ─── Frame 06 LLD Admin ────────────────────────────────────────
{
  const fx = 0;
  const fy = 9400;
  const fw = 2600;
  const fh = 1300;
  const f = frame("06 LLD — Admin console & config", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "LLD · Console + config (items 02–08 · 36 · 38–39 · 46–47 · 53 · 56)",
    "Thin HTML shell in API process. Site tokens → admin CSS. Not a Coolify clone.",
  );

  // Shell wireframe
  rect(fx + 80, fy + 200, 1200, 900, {
    fill: C.bg,
    stroke: C.copper,
    frameId: fid,
    strokeWidth: 3,
  });
  rect(fx + 80, fy + 200, 1200, 72, {
    fill: C.copperSoft,
    stroke: C.copper,
    frameId: fid,
  });
  text(fx + 110, fy + 220, 600, 40, "🦉 Strivon · your VM", {
    fontSize: 24,
    color: C.copper,
    frameId: fid,
  });
  // nav
  rect(fx + 80, fy + 272, 240, 828, {
    fill: C.white,
    stroke: C.line,
    frameId: fid,
  });
  ["Dashboard", "Pull requests", "Settings"].forEach((n, i) => {
    box(fx + 100, fy + 300 + i * 100, 200, 70, n, i === 0 ? "active" : "", i === 0 ? "accent" : "", fid);
  });
  text(fx + 100, fy + 620, 200, 120, "OMIT v1:\nFindings\nRepos\nInvite\nInstance", {
    fontSize: 16,
    color: C.cutStroke,
    frameId: fid,
  });
  // main
  box(fx + 360, fy + 300, 860, 200, "Dashboard", "Sample KPIs → GET /admin/api/kpis\nPRs 24h/7d · severity · queue wait · est cost", "go", fid);
  box(fx + 360, fy + 540, 860, 200, "Pull requests", "work_item rows\n→ github.com/.../pull/N deep links", "go", fid);
  box(fx + 360, fy + 780, 400, 200, "Settings · GitHub", "App ID · PEM\nWebhook URL copy", "go", fid);
  box(fx + 800, fy + 780, 420, 200, "Settings · Keys", "Curated providers\nTest ping · primary model", "go", fid);

  // Right column config
  box(fx + 1360, fy + 200, 1100, 200, "Host FEATURE_*", "Process defaults for review/describe/ask + cadence", "go", fid);
  box(fx + 1360, fy + 440, 1100, 220, ".strivon.toml @ base SHA", "Allowlist ONLY auto.review | auto.describe | auto.ask\nHost-only denylist drops secrets/paths/api_base/system_instructions/push sinks", "go", fid);
  box(fx + 1360, fy + 700, 520, 280, "models.json.example", "openai · anthropic\ngoogle · custom\n(FAQ narrowed)", "go", fid);
  box(fx + 1940, fy + 700, 520, 280, "Purity fence", "Keys on this VM\nNo Strivon cloud\nNo SaaS control plane", "accent", fid);
}

// ─── Frame 07 LLD Trust ────────────────────────────────────────
{
  const fx = 0;
  const fy = 10900;
  const fw = 2600;
  const fh = 1100;
  const f = frame("07 LLD — Trust & honesty surfaces", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "LLD · Trust (items 21–24 · 41–45 · 55 · 59–60)",
    "Close live-path lies. Prefer silence over fake commands and fake panels.",
  );

  const cards = [
    ["Fork hold", "Auto-open skips foreign forks\nuntil maintainer allow", "go"],
    ["Untrusted text", "Fence PR prose in prompts\nAsk fence already live", "go"],
    ["Durable leases", "Postgres actor_lease\n(+ ask quota receipts)", "go"],
    ["Redact logs", "PEM · DB URL · sk- /\nBearer / whsec patterns", "go"],
    ["Site truth", "Drop /cancel\nHide /triage /verify\nHero matches PoC", "go"],
    ["Keys-on-VM copy", "No Strivon cloud\nOwnership sentence", "go"],
    ["Unit + smoke", "Keep ~314 unit tests\n54 glue smoke is the gate", "go"],
    ["Never brand stubs", "No Coming soon\nfor triage/verify", "cut"],
  ];
  cards.forEach((c, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    box(fx + 80 + col * 620, fy + 220 + row * 340, 560, 280, c[0], c[1], c[2], fid);
  });
}

// ─── Frame 08 Swimlanes for 60 ─────────────────────────────────
{
  const fx = 0;
  const fy = 12200;
  const fw = 3600;
  const fh = 3200;
  const f = frame("08 Roadmap — 60 items by layer (swimlanes)", fx, fy, fw, fh);
  const fid = f.id;
  titleBlock(
    fx,
    fy,
    fid,
    "All 60 · swimlanes (not a postage-stamp grid)",
    "Each card is readable. Color = verdict. Grouped by architecture layer.",
  );

  const lanes = [
    {
      name: "A · Install & Coolify feel",
      ids: ["01", "02", "03", "05", "06", "07", "08", "14", "15", "49", "53", "56", "58"],
    },
    {
      name: "B · Core path (must work)",
      ids: ["16", "17", "18", "19", "20", "27", "54", "59"],
    },
    {
      name: "C · Review quality & context",
      ids: ["26", "28", "29", "30", "31", "41", "42"],
    },
    {
      name: "D · Console, metrics, config",
      ids: ["11", "12", "22", "36", "38", "39", "43", "46", "47", "50"],
    },
    {
      name: "E · Trust & marketing honesty",
      ids: ["21", "23", "24", "44", "45", "55"],
    },
    {
      name: "F · HOLD — later",
      ids: ["13", "25", "32", "34", "40", "52", "57"],
    },
    {
      name: "G · CUT — out of PoC",
      ids: ["04", "09", "10", "33", "35", "37", "48", "51", "60"],
    },
  ];

  const byId = Object.fromEntries(items.map((x) => [x.id, x]));
  let y = fy + 180;
  for (const lane of lanes) {
    const rows = Math.ceil(lane.ids.length / 6);
    const laneH = 100 + rows * 150;
    rect(fx + 40, y, 3520, laneH, {
      fill: C.layerFill,
      stroke: C.line,
      frameId: fid,
    });
    text(fx + 60, y + 16, 1200, 32, lane.name, {
      fontSize: 22,
      color: C.copper,
      frameId: fid,
    });
    lane.ids.forEach((id, i) => {
      const it = byId[id];
      if (!it) return;
      const col = i % 6;
      const row = Math.floor(i / 6);
      const style = it.verdict === "GO" ? "go" : it.verdict === "HOLD" ? "hold" : "cut";
      const title = `${it.id} · ${(it.title || "").slice(0, 28)}`;
      const sub = `${it.verdict} — ${(it.oneLiner || "").slice(0, 70)}`;
      box(fx + 60 + col * 580, y + 60 + row * 140, 540, 120, title, sub, style, fid);
    });
    y += laneH + 40;
  }
}

const doc = {
  type: "excalidraw",
  version: 2,
  source: "https://excalidraw.com",
  elements,
  appState: {
    viewBackgroundColor: C.bg,
    gridSize: null,
    currentItemFontFamily: 3,
  },
  files: {},
};

fs.writeFileSync(OUT, JSON.stringify(doc));
const frames = elements.filter((e) => e.type === "frame").map((e) => e.name);
console.log(
  JSON.stringify(
    {
      out: OUT,
      bytes: fs.statSync(OUT).size,
      elements: elements.length,
      frames,
    },
    null,
    2,
  ),
);
