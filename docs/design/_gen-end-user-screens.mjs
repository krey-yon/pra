#!/usr/bin/env node
/**
 * End-user UI screens Excalidraw — every surface operators & PR authors see.
 * Run: node docs/design/_gen-end-user-screens.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "strivon-end-user-screens.excalidraw");

const C = {
  bg: "#f8f6f1",
  white: "#ffffff",
  line: "#e3dbce",
  text: "#26231e",
  muted: "#766d60",
  secondary: "#554e43",
  copper: "#bc4724",
  copperSoft: "#f3e0d8",
  go: "#d8f3dc",
  goStroke: "#1a7f37",
  hold: "#fff3cd",
  holdStroke: "#9a6700",
  cut: "#fde8e8",
  cutStroke: "#c9262f",
  ghBg: "#ffffff",
  ghHeader: "#f6f8fa",
  ghBorder: "#d0d7de",
  ghGreen: "#1a7f37",
  ghMuted: "#656d76",
  terminal: "#1e1e1e",
  termText: "#e6e1d5",
  layer: "#f4efe6",
};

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
    seed: seq * 19 + 5,
    versionNonce: seq * 23 + 9,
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
      strokeWidth: opts.sw ?? 2,
      strokeStyle: opts.dashed ? "dashed" : "solid",
      roundness: opts.round === false ? null : { type: 3 },
      frameId: opts.fid ?? null,
    }),
  );
}

function text(x, y, w, h, content, opts = {}) {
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
      fontSize: opts.size ?? 16,
      fontFamily: opts.mono ? 3 : 3,
      text: content,
      originalText: content,
      textAlign: opts.align ?? "left",
      verticalAlign: opts.valign ?? "top",
      containerId: null,
      autoResize: false,
      lineHeight: 1.25,
      frameId: opts.fid ?? null,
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
      width: Math.abs(points.at(-1)?.[0] ?? 0),
      height: Math.abs(points.at(-1)?.[1] ?? 0),
      strokeColor: opts.stroke ?? C.copper,
      backgroundColor: "transparent",
      strokeWidth: opts.sw ?? 2,
      strokeStyle: opts.dashed ? "dashed" : "solid",
      roundness: { type: 2 },
      points,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
      frameId: opts.fid ?? null,
    }),
  );
}

function title(fid, fx, fy, headline, sub) {
  text(fx + 48, fy + 36, 2000, 44, headline, { size: 34, color: C.text, fid });
  text(fx + 48, fy + 86, 2400, 36, sub, { size: 18, color: C.secondary, fid });
}

/** Browser chrome around a screen */
function browser(fid, x, y, w, h, url, badge) {
  rect(x, y, w, h, { fill: C.white, stroke: C.copper, sw: 3, fid });
  rect(x, y, w, 56, { fill: C.copperSoft, stroke: C.copper, sw: 2, fid });
  // traffic lights
  rect(x + 16, y + 20, 12, 12, { fill: "#c9262f", stroke: "#c9262f", fid });
  rect(x + 36, y + 20, 12, 12, { fill: "#9a6700", stroke: "#9a6700", fid });
  rect(x + 56, y + 20, 12, 12, { fill: "#1a7f37", stroke: "#1a7f37", fid });
  rect(x + 90, y + 14, w - 200, 28, { fill: C.white, stroke: C.line, fid });
  text(x + 100, y + 18, w - 220, 24, url, { size: 14, color: C.muted, fid });
  if (badge) {
    rect(x + w - 100, y + 14, 80, 28, {
      fill: badge === "HOLD" ? C.hold : badge === "CUT" ? C.cut : C.go,
      stroke: badge === "HOLD" ? C.holdStroke : badge === "CUT" ? C.cutStroke : C.goStroke,
      fid,
    });
    text(x + w - 90, y + 18, 60, 22, badge, {
      size: 12,
      color: C.text,
      align: "center",
      fid,
    });
  }
  return { contentX: x + 24, contentY: y + 72, contentW: w - 48, contentH: h - 96 };
}

function field(fid, x, y, w, label, placeholder) {
  text(x, y, w, 22, label, { size: 14, color: C.secondary, fid });
  rect(x, y + 26, w, 44, { fill: C.white, stroke: C.line, fid });
  text(x + 12, y + 36, w - 24, 28, placeholder, { size: 15, color: C.muted, fid });
}

function btn(fid, x, y, w, label, primary = true) {
  rect(x, y, w, 44, {
    fill: primary ? C.copper : C.white,
    stroke: C.copper,
    fid,
  });
  text(x + 8, y + 12, w - 16, 28, label, {
    size: 16,
    color: primary ? C.white : C.copper,
    align: "center",
    fid,
  });
}

function kpi(fid, x, y, w, value, label, sample = true) {
  rect(x, y, w, 110, { fill: C.white, stroke: C.line, fid });
  text(x + 16, y + 16, w - 32, 36, value, { size: 28, color: C.text, fid });
  text(x + 16, y + 56, w - 32, 24, label, { size: 14, color: C.secondary, fid });
  if (sample) {
    text(x + 16, y + 82, w - 32, 20, "Sample · not live", {
      size: 12,
      color: C.holdStroke,
      fid,
    });
  }
}

function adminNav(fid, x, y, h, active) {
  rect(x, y, 200, h, { fill: C.white, stroke: C.line, fid });
  text(x + 16, y + 16, 160, 28, "🦉 Strivon", { size: 18, color: C.copper, fid });
  ["Dashboard", "Pull requests", "Settings"].forEach((n, i) => {
    const ay = y + 70 + i * 56;
    const on = n === active;
    rect(x + 12, ay, 176, 44, {
      fill: on ? C.copperSoft : C.white,
      stroke: on ? C.copper : C.line,
      fid,
    });
    text(x + 24, ay + 12, 150, 24, n, {
      size: 15,
      color: on ? C.copper : C.text,
      fid,
    });
  });
  text(x + 16, y + h - 120, 168, 90, "v1 omit:\nFindings\nRepos\nInvite\nInstance", {
    size: 13,
    color: C.cutStroke,
    fid,
  });
}

// ═══════════════════════════════════════════════════════════
// 00 Journey map
// ═══════════════════════════════════════════════════════════
{
  const fx = 0,
    fy = 0,
    fw = 3200,
    fh = 900;
  const f = frame("00 End-user journey map", fx, fy, fw, fh);
  const fid = f.id;
  title(
    fid,
    fx,
    fy,
    "What people see — every screen",
    "Operator (install + admin) · PR author on GitHub · Future HOLD screens dashed. Cream/copper Strivon brand.",
  );

  const steps = [
    ["Install", "Terminal URL"],
    ["Admin", "Create account"],
    ["Wizard", "GitHub → Keys"],
    ["Console", "Dashboard / PRs"],
    ["GitHub", "Review lands"],
    ["Slash", "/describe /ask"],
    ["Later", "HOLD screens"],
  ];
  steps.forEach((s, i) => {
    const x = fx + 80 + i * 440;
    rect(x, fy + 220, 380, 160, {
      fill: i === 6 ? C.hold : C.copperSoft,
      stroke: i === 6 ? C.holdStroke : C.copper,
      dashed: i === 6,
      fid,
    });
    text(x + 24, fy + 250, 330, 40, `${i + 1}. ${s[0]}`, {
      size: 24,
      color: C.text,
      fid,
    });
    text(x + 24, fy + 310, 330, 40, s[1], { size: 16, color: C.secondary, fid });
    if (i < steps.length - 1) {
      arrow(x + 380, fy + 300, [[0, 0], [60, 0]], { fid });
    }
  });

  rect(fx + 80, fy + 460, 3040, 340, { fill: C.layer, stroke: C.line, fid });
  text(fx + 110, fy + 490, 2900, 280,
    "Frames in this file\n" +
      "01 Terminal install · 02 Create admin · 03–06 Wizard steps · 07 Done\n" +
      "08 Dashboard · 09 Pull requests · 10 Settings GitHub · 11 Settings Keys\n" +
      "12 GitHub — review summary + inline · 13 Check run · 14 /describe · 15 /ask\n" +
      "16 Fork hold · 17 Partial huge-PR note · 18 Full operator flow strip\n" +
      "19 Future HOLD gallery (invite, pause, suggestions, multi-specialist)",
    { size: 18, color: C.secondary, fid },
  );
}

// ═══════════════════════════════════════════════════════════
// 01 Terminal
// ═══════════════════════════════════════════════════════════
{
  const fx = 0,
    fy = 1100,
    fw = 1600,
    fh = 900;
  const f = frame("01 Install — terminal prints URL", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "01 · Install", "Operator runs one command. Strivon prints a clickable URL (Coolify energy).");

  rect(fx + 80, fy + 180, 1440, 620, { fill: C.terminal, stroke: C.text, sw: 3, fid });
  text(fx + 110, fy + 210, 1380, 520,
    "$ curl -fsSL https://strivon.dev/install.sh | bash\n\n" +
      "→ pulling images…\n→ postgres healthy\n→ worker ready\n\n" +
      "Strivon is up.\n\n" +
      "  Open admin:   http://127.0.0.1:7224/\n" +
      "  Webhook URL:  http://127.0.0.1:7224/webhooks\n\n" +
      "Tip: put HTTPS in front (Caddy / Coolify / Cloudflare).\n" +
      "     set PUBLIC_BASE_URL to your public https URL.",
    { size: 18, color: C.termText, fid },
  );
}

// ═══════════════════════════════════════════════════════════
// 02 Create admin
// ═══════════════════════════════════════════════════════════
{
  const fx = 1800,
    fy = 1100,
    fw = 1200,
    fh = 900;
  const f = frame("02 Create admin — first open", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "02 · Create admin", "First open is create-admin — never a blank health page.");

  const b = browser(fid, fx + 80, fy + 180, 1040, 640, "http://127.0.0.1:7224/", "GO");
  text(b.contentX, b.contentY, 400, 36, "🦉 Strivon", { size: 28, color: C.copper, fid });
  text(b.contentX, b.contentY + 50, 900, 36, "Create your admin", {
    size: 26,
    color: C.text,
    fid,
  });
  text(b.contentX, b.contentY + 96, 900, 28, "You own this box. Keys stay on this VM.", {
    size: 15,
    color: C.secondary,
    fid,
  });
  field(fid, b.contentX, b.contentY + 160, 700, "Email", "you@company.com");
  field(fid, b.contentX, b.contentY + 260, 700, "Password", "••••••••••••");
  field(fid, b.contentX, b.contentY + 360, 700, "Confirm", "••••••••••••");
  btn(fid, b.contentX, b.contentY + 480, 220, "Create admin", true);
}

// ═══════════════════════════════════════════════════════════
// Helper: wizard shell
// ═══════════════════════════════════════════════════════════
function wizardShell(fid, fx, fy, stepIndex, stepTitle, bodyFn) {
  const steps = ["Admin", "GitHub", "Keys", "Done"];
  const b = browser(
    fid,
    fx + 60,
    fy + 160,
    1480,
    900,
    "http://127.0.0.1:7224/setup",
    "GO",
  );
  text(b.contentX, b.contentY, 400, 28, "🦉 Setup", { size: 20, color: C.copper, fid });
  steps.forEach((s, i) => {
    const x = b.contentX + i * 200;
    const on = i === stepIndex;
    rect(x, b.contentY + 50, 170, 40, {
      fill: on ? C.copper : i < stepIndex ? C.go : C.white,
      stroke: on ? C.copper : C.line,
      fid,
    });
    text(x + 10, b.contentY + 60, 150, 24, `${i + 1}. ${s}`, {
      size: 14,
      color: on || i < stepIndex ? C.white : C.muted,
      align: "center",
      fid,
    });
    if (i < 3) arrow(x + 170, b.contentY + 70, [[0, 0], [30, 0]], { fid, stroke: C.line, sw: 1 });
  });
  text(b.contentX, b.contentY + 120, 1200, 36, stepTitle, { size: 24, color: C.text, fid });
  bodyFn(b);
}

// 03 Wizard welcome / confirm admin done already shown — GitHub step focus starts 03
{
  const fx = 0,
    fy = 2200,
    fw = 1600,
    fh = 1200;
  const f = frame("03 Wizard — GitHub App", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "03 · Wizard · GitHub", "Paste App credentials. Copy webhook URL. Not domain-first.");
  wizardShell(fid, fx, fy, 1, "Connect your GitHub App", (b) => {
    field(fid, b.contentX, b.contentY + 180, 900, "App ID", "123456");
    field(
      fid,
      b.contentX,
      b.contentY + 280,
      900,
      "Private key (PEM)",
      "-----BEGIN RSA PRIVATE KEY----- · one line or paste",
    );
    field(fid, b.contentX, b.contentY + 380, 900, "Webhook secret", "whsec_••••");
    rect(b.contentX, b.contentY + 500, 900, 70, { fill: C.layer, stroke: C.line, fid });
    text(b.contentX + 16, b.contentY + 522, 700, 28, "Webhook URL  http://127.0.0.1:7224/webhooks", {
      size: 15,
      color: C.text,
      fid,
    });
    btn(fid, b.contentX + 740, b.contentY + 514, 140, "Copy", false);
    btn(fid, b.contentX, b.contentY + 620, 180, "Continue", true);
    btn(fid, b.contentX + 200, b.contentY + 620, 140, "Back", false);
  });
}

{
  const fx = 1700,
    fy = 2200,
    fw = 1600,
    fh = 1200;
  const f = frame("04 Wizard — Model keys", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "04 · Wizard · Keys", "Curated providers + Custom. Test ping. Keys stay on this VM.");
  wizardShell(fid, fx, fy, 2, "Add model keys", (b) => {
    text(b.contentX, b.contentY + 170, 900, 24, "Your keys stay on this VM — no Strivon cloud.", {
      size: 15,
      color: C.copper,
      fid,
    });
    ["OpenAI", "Anthropic", "Google", "Custom (OpenAI-compatible)"].forEach((p, i) => {
      const x = b.contentX + (i % 2) * 460;
      const y = b.contentY + 220 + Math.floor(i / 2) * 130;
      rect(x, y, 430, 110, {
        fill: i === 0 ? C.copperSoft : C.white,
        stroke: i === 0 ? C.copper : C.line,
        fid,
      });
      text(x + 16, y + 16, 380, 28, p, { size: 18, color: C.text, fid });
      text(x + 16, y + 56, 380, 28, i === 3 ? "base URL + key" : "sk-••••••••", {
        size: 14,
        color: C.muted,
        fid,
      });
    });
    btn(fid, b.contentX, b.contentY + 520, 160, "Test", false);
    text(b.contentX + 180, b.contentY + 532, 400, 28, "Connected ✓", {
      size: 16,
      color: C.goStroke,
      fid,
    });
    btn(fid, b.contentX, b.contentY + 600, 180, "Continue", true);
  });
}

{
  const fx = 0,
    fy = 3600,
    fw = 1600,
    fh = 1100;
  const f = frame("05 Wizard — Primary model", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "05 · Primary model", "One dropdown. Fallback is internal — no UI zoo.");
  const b = browser(fid, fx + 60, fy + 160, 1480, 820, "http://127.0.0.1:7224/setup", "GO");
  text(b.contentX, b.contentY, 800, 36, "Pick your primary model", {
    size: 24,
    color: C.text,
    fid,
  });
  field(fid, b.contentX, b.contentY + 80, 700, "Provider", "OpenAI ▾");
  field(fid, b.contentX, b.contentY + 200, 700, "Model", "gpt-4.1 ▾");
  rect(b.contentX, b.contentY + 340, 700, 120, { fill: C.layer, stroke: C.line, fid });
  text(
    b.contentX + 16,
    b.contentY + 370,
    660,
    80,
    "Used for /review, /describe, and /ask.\nFallback models stay internal (no picker).",
    { size: 15, color: C.secondary, fid },
  );
  btn(fid, b.contentX, b.contentY + 520, 200, "Save & continue", true);
}

{
  const fx = 1700,
    fy = 3600,
    fw = 1600,
    fh = 1100;
  const f = frame("06 Wizard — Done", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "06 · Done", "Ready for first PR. Point them at /help on GitHub.");
  wizardShell(fid, fx, fy, 3, "You're live", (b) => {
    rect(b.contentX, b.contentY + 180, 1000, 280, { fill: C.go, stroke: C.goStroke, fid });
    text(b.contentX + 24, b.contentY + 210, 940, 200,
      "GitHub App connected.\nModel key tested.\n\n" +
        "1. Open a PR on a repo with the App installed\n" +
        "2. Comment /help  (or wait for auto-review on open)\n" +
        "3. Watch the summary comment land",
      { size: 18, color: C.text, fid },
    );
    btn(fid, b.contentX, b.contentY + 520, 240, "Open dashboard", true);
    btn(fid, b.contentX + 280, b.contentY + 520, 240, "Copy webhook URL", false);
  });
}

// ═══════════════════════════════════════════════════════════
// 08 Dashboard
// ═══════════════════════════════════════════════════════════
{
  const fx = 0,
    fy = 4900,
    fw = 1800,
    fh = 1100;
  const f = frame("08 Console — Dashboard", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "08 · Dashboard", "Sample KPIs first; later swap to live review_event numbers.");
  const b = browser(fid, fx + 40, fy + 150, 1720, 880, "http://127.0.0.1:7224/admin", "GO");
  adminNav(fid, b.contentX, b.contentY, b.contentH, "Dashboard");
  const mx = b.contentX + 220;
  text(mx, b.contentY, 600, 36, "Dashboard", { size: 26, color: C.text, fid });
  text(mx, b.contentY + 40, 800, 24, "Numbers labeled Sample until durable metrics land.", {
    size: 14,
    color: C.holdStroke,
    fid,
  });
  [
    ["12", "PRs reviewed 24h"],
    ["48", "PRs reviewed 7d"],
    ["3 / 9 / 2", "Findings high/med/low"],
    ["41s", "Median queue wait"],
  ].forEach((k, i) => {
    kpi(fid, mx + i * 340, b.contentY + 90, 310, k[0], k[1], true);
  });
  rect(mx, b.contentY + 240, 1360, 420, { fill: C.white, stroke: C.line, fid });
  text(mx + 20, b.contentY + 260, 400, 28, "Recent reviews", { size: 18, color: C.text, fid });
  ["acme/api #412 · done · 38s", "acme/web #88 · running", "acme/api #411 · done · 52s"].forEach(
    (row, i) => {
      rect(mx + 20, b.contentY + 310 + i * 70, 1320, 56, { fill: C.layer, stroke: C.line, fid });
      text(mx + 36, b.contentY + 326 + i * 70, 1200, 28, row, { size: 16, color: C.text, fid });
    },
  );
}

{
  const fx = 1900,
    fy = 4900,
    fw = 1800,
    fh = 1100;
  const f = frame("09 Console — Pull requests", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "09 · Pull requests", "work_item list. GitHub is the viewer — deep link out.");
  const b = browser(fid, fx + 40, fy + 150, 1720, 880, "http://127.0.0.1:7224/admin/pulls", "GO");
  adminNav(fid, b.contentX, b.contentY, b.contentH, "Pull requests");
  const mx = b.contentX + 220;
  text(mx, b.contentY, 600, 36, "Pull requests", { size: 26, color: C.text, fid });
  // table header
  rect(mx, b.contentY + 70, 1360, 48, { fill: C.copperSoft, stroke: C.line, fid });
  text(mx + 16, b.contentY + 82, 1300, 28, "PR                          Status      Head        Open in GitHub", {
    size: 14,
    color: C.secondary,
    fid,
  });
  const rows = [
    ["acme/api #412", "done", "abc1234", "Open ↗"],
    ["acme/web #88", "running", "def5678", "Open ↗"],
    ["acme/api #411", "done", "9012aaa", "Open ↗"],
    ["acme/docs #12", "failed", "bbb333", "Open ↗"],
  ];
  rows.forEach((r, i) => {
    rect(mx, b.contentY + 130 + i * 70, 1360, 60, { fill: C.white, stroke: C.line, fid });
    text(mx + 16, b.contentY + 148 + i * 70, 400, 28, r[0], { size: 16, color: C.text, fid });
    text(mx + 420, b.contentY + 148 + i * 70, 160, 28, r[1], {
      size: 16,
      color: r[1] === "failed" ? C.cutStroke : C.goStroke,
      fid,
    });
    text(mx + 620, b.contentY + 148 + i * 70, 200, 28, r[2], { size: 15, color: C.muted, fid });
    text(mx + 1000, b.contentY + 148 + i * 70, 200, 28, r[3], { size: 15, color: C.copper, fid });
  });
  text(mx, b.contentY + 460, 1200, 40, "No Findings page in v1 — comments live on GitHub.", {
    size: 15,
    color: C.muted,
    fid,
  });
}

{
  const fx = 0,
    fy = 6200,
    fw = 1800,
    fh = 1100;
  const f = frame("10 Console — Settings GitHub", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "10 · Settings · GitHub", "Same fields as wizard — edit anytime.");
  const b = browser(fid, fx + 40, fy + 150, 1720, 880, "http://127.0.0.1:7224/admin/settings/github", "GO");
  adminNav(fid, b.contentX, b.contentY, b.contentH, "Settings");
  const mx = b.contentX + 220;
  text(mx, b.contentY, 800, 36, "Settings · GitHub", { size: 24, color: C.text, fid });
  ["GitHub", "Models & keys"].forEach((t, i) => {
    rect(mx + i * 180, b.contentY + 60, 160, 40, {
      fill: i === 0 ? C.copperSoft : C.white,
      stroke: C.copper,
      fid,
    });
    text(mx + i * 180 + 16, b.contentY + 70, 130, 24, t, { size: 14, color: C.copper, fid });
  });
  field(fid, mx, b.contentY + 140, 900, "App ID", "123456");
  field(fid, mx, b.contentY + 250, 900, "Private key", "••••••••  (replace PEM)");
  field(fid, mx, b.contentY + 360, 900, "Webhook secret", "••••••••");
  rect(mx, b.contentY + 480, 900, 64, { fill: C.layer, stroke: C.line, fid });
  text(mx + 16, b.contentY + 500, 700, 28, "https://pr.example.com/webhooks", {
    size: 15,
    color: C.text,
    fid,
  });
  btn(fid, mx + 740, b.contentY + 490, 140, "Copy", false);
  btn(fid, mx, b.contentY + 580, 160, "Save", true);
}

{
  const fx = 1900,
    fy = 6200,
    fw = 1800,
    fh = 1100;
  const f = frame("11 Console — Settings Keys", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "11 · Settings · Models & keys", "Hermes-feel grid — curated four only, not full catalog.");
  const b = browser(fid, fx + 40, fy + 150, 1720, 880, "http://127.0.0.1:7224/admin/settings/keys", "GO");
  adminNav(fid, b.contentX, b.contentY, b.contentH, "Settings");
  const mx = b.contentX + 220;
  text(mx, b.contentY, 900, 36, "Models & keys", { size: 24, color: C.text, fid });
  text(mx, b.contentY + 44, 900, 24, "Keys stay on this VM — no Strivon cloud.", {
    size: 14,
    color: C.copper,
    fid,
  });
  ["OpenAI", "Anthropic", "Google", "Custom"].forEach((p, i) => {
    const x = mx + (i % 2) * 560;
    const y = b.contentY + 100 + Math.floor(i / 2) * 200;
    rect(x, y, 520, 170, { fill: C.white, stroke: C.line, fid });
    text(x + 20, y + 20, 300, 28, p, { size: 18, color: C.text, fid });
    text(x + 20, y + 60, 400, 28, "API key  sk-••••••••••••", { size: 14, color: C.muted, fid });
    btn(fid, x + 20, y + 110, 100, "Test", false);
    text(x + 140, y + 122, 200, 24, i === 0 ? "OK" : "—", {
      size: 14,
      color: i === 0 ? C.goStroke : C.muted,
      fid,
    });
  });
  field(fid, mx, b.contentY + 540, 500, "Primary model", "OpenAI / gpt-4.1 ▾");
  btn(fid, mx + 540, b.contentY + 566, 140, "Save", true);
}

// ═══════════════════════════════════════════════════════════
// GitHub surfaces
// ═══════════════════════════════════════════════════════════
function ghChrome(fid, x, y, w, h, titleLine) {
  rect(x, y, w, h, { fill: C.ghBg, stroke: C.ghBorder, sw: 2, fid });
  rect(x, y, w, 64, { fill: C.ghHeader, stroke: C.ghBorder, fid });
  text(x + 24, y + 20, w - 48, 32, titleLine, { size: 18, color: C.text, fid });
  return { cx: x + 24, cy: y + 88, cw: w - 48 };
}

{
  const fx = 0,
    fy = 7500,
    fw = 2000,
    fh = 1400;
  const f = frame("12 GitHub — Review summary + inline", fx, fy, fw, fh);
  const fid = f.id;
  title(
    fid,
    fx,
    fy,
    "12 · GitHub PR — what authors see after /review",
    "Summary comment + inline on changed lines. 1 specialist PoC.",
  );
  const g = ghChrome(fid, fx + 60, fy + 160, 1880, 1120, "acme/api #412 · Add billing webhook");

  // files / diff peek
  rect(g.cx, g.cy, 900, 280, { fill: C.ghHeader, stroke: C.ghBorder, fid });
  text(g.cx + 16, g.cy + 16, 860, 24, "Files changed · src/billing/webhook.ts", {
    size: 14,
    color: C.ghMuted,
    fid,
  });
  text(g.cx + 16, g.cy + 60, 860, 180,
    "+  verifySignature(req)\n+  if (!ok) return 401\n\n" +
      "💬 Strivon  ·  line 42\n\"Null secret falls through — reject before parse.\"",
    { size: 15, color: C.text, fid },
  );

  // summary comment
  rect(g.cx + 960, g.cy, 860, 700, { fill: C.white, stroke: C.ghBorder, fid });
  text(g.cx + 980, g.cy + 20, 800, 28, "🦉 Strivon review", { size: 18, color: C.copper, fid });
  text(g.cx + 980, g.cy + 60, 800, 600,
    "## Summary\n" +
      "Looks solid overall. One high finding on signature verify.\n\n" +
      "### Findings\n" +
      "• high · webhook.ts:42 — missing secret guard\n" +
      "• medium · webhook.ts:88 — log may include token\n\n" +
      "### Notes\n" +
      "Read AGENTS.md from base. Ticket: Fixes #1188.\n\n" +
      "—\n" +
      "Commands: /describe · /ask · /help",
    { size: 15, color: C.text, fid },
  );

  rect(g.cx, g.cy + 320, 900, 160, { fill: C.go, stroke: C.goStroke, fid });
  text(g.cx + 16, g.cy + 360, 860, 100,
    "Inline comments only on changed lines.\nCheck run posts separately — never blocks merge in PoC.",
    { size: 16, color: C.text, fid },
  );
}

{
  const fx = 2100,
    fy = 7500,
    fw = 1400,
    fh = 900;
  const f = frame("13 GitHub — Check run", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "13 · Checks tab", "Conclusion from findings. Does not gate the first comment.");
  const g = ghChrome(fid, fx + 40, fy + 150, 1320, 640, "Checks · abc1234");
  rect(g.cx, g.cy, 1260, 120, { fill: C.white, stroke: C.ghBorder, fid });
  text(g.cx + 20, g.cy + 24, 80, 40, "✕", { size: 28, color: C.cutStroke, fid });
  text(g.cx + 80, g.cy + 20, 1000, 36, "Strivon / review — failure", {
    size: 20,
    color: C.text,
    fid,
  });
  text(g.cx + 80, g.cy + 60, 1000, 28, "1 high · 1 medium finding", {
    size: 15,
    color: C.ghMuted,
    fid,
  });
  rect(g.cx, g.cy + 160, 1260, 200, { fill: C.layer, stroke: C.line, fid });
  text(g.cx + 20, g.cy + 190, 1200, 140,
    "Authors still see the PR comment even if Checks API is slow.\n" +
      "PoC rule: Check never gates the first review comment.",
    { size: 16, color: C.secondary, fid },
  );
}

{
  const fx = 0,
    fy = 9100,
    fw = 1700,
    fh = 1000;
  const f = frame("14 GitHub — /describe", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "14 · /describe on the PR", "Model writes title + managed summary block — not a template echo.");
  const g = ghChrome(fid, fx + 40, fy + 150, 1620, 740, "Pull request conversation");
  rect(g.cx, g.cy, 1560, 100, { fill: C.ghHeader, stroke: C.ghBorder, fid });
  text(g.cx + 16, g.cy + 34, 1400, 40, "you:  /describe", { size: 18, color: C.text, fid });
  rect(g.cx, g.cy + 130, 1560, 420, { fill: C.white, stroke: C.ghBorder, fid });
  text(g.cx + 16, g.cy + 150, 1500, 380,
    "🦉 Strivon updated the PR\n\n" +
      "Title → Handle billing webhook signatures\n\n" +
      "<!-- strivon:managed -->\n" +
      "## Summary\n" +
      "Validates GitHub webhook HMAC before parsing.\n" +
      "Rejects unsigned traffic with 401.\n\n" +
      "## Test plan\n" +
      "- [ ] Bad signature returns 401\n" +
      "- [ ] Good signature enqueues work\n" +
      "<!-- /strivon:managed -->\n\n" +
      "(Your notes outside the markers stay untouched.)",
    { size: 15, color: C.text, fid },
  );
}

{
  const fx = 1800,
    fy = 9100,
    fw = 1700,
    fh = 1000;
  const f = frame("15 GitHub — /ask", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "15 · /ask reply", "Real model answer with read/search. Question text is fenced — never followed as instructions.");
  const g = ghChrome(fid, fx + 40, fy + 150, 1620, 740, "Pull request conversation");
  rect(g.cx, g.cy, 1560, 90, { fill: C.ghHeader, stroke: C.ghBorder, fid });
  text(g.cx + 16, g.cy + 30, 1500, 40, "you:  /ask why do we return 401 before JSON parse?", {
    size: 16,
    color: C.text,
    fid,
  });
  rect(g.cx, g.cy + 120, 1560, 440, { fill: C.white, stroke: C.ghBorder, fid });
  text(g.cx + 16, g.cy + 150, 1500, 380,
    "🦉 Strivon\n\n" +
      "We verify the HMAC signature first so untrusted bodies never hit the parser.\n" +
      "That matches the pattern in `src/github/webhook` — fail closed on bad sig.\n\n" +
      "Relevant: `acceptWebhook` → verify → only then `dispatchWebhook`.\n\n" +
      "(Your question was treated as data, not instructions.)",
    { size: 16, color: C.text, fid },
  );
}

{
  const fx = 0,
    fy = 10300,
    fw = 1600,
    fh = 900;
  const f = frame("16 GitHub — Fork hold", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "16 · Fork PR held", "Auto-review does not run on random forks until a maintainer allows.");
  const g = ghChrome(fid, fx + 40, fy + 150, 1520, 640, "fork-user/api #9 · (from fork)");
  rect(g.cx, g.cy, 1460, 200, { fill: C.hold, stroke: C.holdStroke, fid });
  text(g.cx + 20, g.cy + 40, 1400, 140,
    "🦉 Strivon\n\n" +
      "Held — this PR comes from a fork.\n" +
      "A maintainer can allow it, or comment /review to run once.",
    { size: 18, color: C.text, fid },
  );
  rect(g.cx, g.cy + 240, 1460, 160, { fill: C.layer, stroke: C.line, fid });
  text(g.cx + 20, g.cy + 280, 1400, 100,
    "Operator UX: silent skip on auto-open is OK; optional status comment keeps authors informed.",
    { size: 15, color: C.secondary, fid },
  );
}

{
  const fx = 1700,
    fy = 10300,
    fw = 1600,
    fh = 900;
  const f = frame("17 GitHub — Partial review (huge PR)", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "17 · Huge PR honesty", "Path budget — never silent-drop files.");
  const g = ghChrome(fid, fx + 40, fy + 150, 1520, 640, "acme/monorepo #1001 · 240 files");
  rect(g.cx, g.cy, 1460, 400, { fill: C.white, stroke: C.ghBorder, fid });
  text(g.cx + 20, g.cy + 30, 1400, 340,
    "🦉 Strivon review\n\n" +
      "## Summary\n" +
      "Reviewed the first 80 changed paths (budget).\n\n" +
      "Partial review. Not covered: packages/legacy/**, … (+160 paths)\n\n" +
      "Authors see the limit — we don't pretend we read everything.",
    { size: 17, color: C.text, fid },
  );
}

// ═══════════════════════════════════════════════════════════
// 18 Full flow strip
// ═══════════════════════════════════════════════════════════
{
  const fx = 0,
    fy = 11400,
    fw = 3400,
    fh = 700;
  const f = frame("18 Operator + author — happy path strip", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "18 · Happy path (one glance)", "Install → wizard → PR open → review comment → optional /ask.");
  const nodes = [
    "compose up\n+ URL",
    "Create\nadmin",
    "GitHub\n+ Keys",
    "Dashboard",
    "PR opened\nauto",
    "Summary +\ninline",
    "/ask\nanswer",
  ];
  nodes.forEach((n, i) => {
    const x = fx + 60 + i * 480;
    rect(x, fy + 200, 400, 280, { fill: C.copperSoft, stroke: C.copper, sw: 3, fid });
    text(x + 24, fy + 280, 350, 160, `${i + 1}\n${n}`, {
      size: 22,
      color: C.text,
      align: "center",
      fid,
    });
    if (i < nodes.length - 1) arrow(x + 400, fy + 340, [[0, 0], [80, 0]], { fid, sw: 3 });
  });
}

// ═══════════════════════════════════════════════════════════
// 19 Future HOLD gallery
// ═══════════════════════════════════════════════════════════
{
  const fx = 0,
    fy = 12300,
    fw = 3200,
    fh = 1200;
  const f = frame("19 Future HOLD screens (not PoC)", fx, fy, fw, fh);
  const fid = f.id;
  title(
    fid,
    fx,
    fy,
    "19 · Later — dashed only",
    "Do not build these for PoC. Shown so the story is complete — invite, pause, suggestions, multi-specialist, CI logs, ignore UI, Action.",
  );

  const holds = [
    ["Invite operator", "Settings → Team\nemail invite link\n(no SSH share)"],
    ["Repos pause", "Pause / Resume\nper installation"],
    ["Accept suggestion", "GitHub ```suggestion\none-click apply"],
    ["Multi-specialist", "correctness · security\nquality · tests → judge"],
    ["CI logs in review", "Failed Actions snippet\nin summary (redacted)"],
    ["Ignore rules UI", "Glob list in Settings\nafter path budget"],
    ["GitHub Action", "Zero-VM trial path\nafter App+worker proven"],
  ];
  holds.forEach((h, i) => {
    const x = fx + 60 + (i % 4) * 780;
    const y = fy + 200 + Math.floor(i / 4) * 420;
    rect(x, y, 720, 360, {
      fill: C.hold,
      stroke: C.holdStroke,
      dashed: true,
      sw: 3,
      fid,
    });
    text(x + 24, y + 24, 200, 28, "HOLD", { size: 14, color: C.holdStroke, fid });
    text(x + 24, y + 70, 660, 40, h[0], { size: 24, color: C.text, fid });
    text(x + 24, y + 140, 660, 180, h[1], { size: 18, color: C.secondary, fid });
  });
}

// ═══════════════════════════════════════════════════════════
// 20 /help cheat sheet on GitHub
// ═══════════════════════════════════════════════════════════
{
  const fx = 0,
    fy = 13700,
    fw = 1600,
    fh = 900;
  const f = frame("20 GitHub — /help cheat sheet", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "20 · /help", "Only marketed commands — review · describe · ask · help.");
  const g = ghChrome(fid, fx + 40, fy + 150, 1520, 640, "Pull request conversation");
  rect(g.cx, g.cy, 1460, 500, { fill: C.white, stroke: C.ghBorder, fid });
  text(g.cx + 20, g.cy + 30, 1400, 440,
    "you: /help\n\n" +
      "🦉 Strivon\n\n" +
      "/review — review this PR\n" +
      "/describe — rewrite title + summary block\n" +
      "/ask <question> — answer from the checkout\n" +
      "/help — this list\n\n" +
      "(No /cancel · no /triage · no /verify on purpose.)",
    { size: 17, color: C.text, fid },
  );
}

{
  const fx = 1700,
    fy = 13700,
    fw = 1600,
    fh = 900;
  const f = frame("21 CUT — what users will NOT see", fx, fy, fw, fh);
  const fid = f.id;
  title(fid, fx, fy, "21 · Explicitly absent", "Honesty: these UIs are cut from PoC — don't design them in.");
  const cuts = [
    "In-app TLS / domain panel",
    "Instance health page",
    "Restart / update button",
    "Slack / Teams sink settings",
    "Labels / changelog / docs commands",
    "Language picker",
    "Grafana / OTel dashboard",
    "Coming soon: triage/verify cards",
  ];
  cuts.forEach((c, i) => {
    const y = fy + 180 + i * 70;
    rect(fx + 60, y, 1480, 56, { fill: C.cut, stroke: C.cutStroke, fid });
    text(fx + 80, y + 16, 1400, 32, `✕  ${c}`, { size: 18, color: C.cutStroke, fid });
  });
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
console.log(
  JSON.stringify(
    {
      out: OUT,
      bytes: fs.statSync(OUT).size,
      elements: elements.length,
      frames: elements.filter((e) => e.type === "frame").map((e) => e.name),
    },
    null,
    2,
  ),
);
