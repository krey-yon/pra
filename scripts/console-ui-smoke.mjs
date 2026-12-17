/** Isolated UI verification against explicit fixtures; no database or live provider calls. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { consolePage } from "../src/console/view.ts";

const output = new URL("../output/console-redesign/", import.meta.url);
const assets = new URL("../src/console/assets/", import.meta.url);
const now = new Date();
const complete = { githubConfigured: true, providerConfigured: true, complete: true };
const connection = {
  id: "model-1",
  provider: "anthropic",
  modelId: "claude-sonnet-4-5",
  active: true,
  configured: true,
  hasApiKey: true,
  testedAt: now.toISOString(),
};
const repositories = ["core", "console", "worker"].map((name, index) => ({
  githubId: String(index + 1),
  installationId: 10,
  owner: "acme",
  name,
  url: `https://github.com/acme/${name}`,
  private: true,
  defaultBranch: "main",
  description: [
    "Core review engine and GitHub integration",
    "Self-hosted administration console",
    "Durable review processing",
  ][index],
  enabled: index < 2,
}));
const reviews = Array.from({ length: 8 }, (_, index) => ({
  id: `run-${index}-abcdef12`,
  owner: "acme",
  repository: repositories[index % 3].name,
  prNumber: 142 - index,
  command: "review",
  status: ["completed", "running", "failed", "queued"][index % 4],
  headSha: "a7b2c8d4e9f1",
  queuedAt: new Date(now - index * 3600000).toISOString(),
  publishedAt: index % 4 === 0 ? now.toISOString() : null,
  findings: index % 4,
  githubUrl: `https://github.com/acme/core/pull/${142 - index}`,
}));
const findings = reviews.slice(0, 5).map((run, index) => ({
  id: `finding-${index}`,
  runId: run.id,
  owner: run.owner,
  repository: run.repository,
  prNumber: run.prNumber,
  publishedAt: now.toISOString(),
  path: ["src/auth/session.ts", "src/queue/worker.ts", "src/api/reviews.ts"][index % 3],
  line: 42 + index,
  body: "The retry path can publish a duplicate review when the lease expires during the GitHub request.",
  severity: ["high", "medium", "low"][index % 3],
  githubUrl: run.githubUrl,
  headSha: run.headSha,
}));
const activity = Array.from({ length: 65 }, (_, index) => ({
  id: `event-${index}`,
  runId: reviews[index % reviews.length].id,
  owner: "acme",
  repository: reviews[index % reviews.length].repository,
  prNumber: reviews[index % reviews.length].prNumber,
  event: [
    "completed",
    "publishing",
    "prepared",
    "claimed",
    "queued",
    "failed",
    "publication_uncertain",
  ][index % 7],
  occurredAt: new Date(now - index * 60000).toISOString(),
}));
const setup = {
  setup: complete,
  github: {
    appId: "42",
    installationId: 10,
    hasPrivateKey: true,
    configured: true,
    testedAt: now.toISOString(),
  },
  provider: connection,
  connections: [connection],
  providers: ["anthropic", "openai", "groq", "deepseek", "google", "custom"].map((id) => ({
    id,
    name: id === "openai" ? "OpenAI" : id[0].toUpperCase() + id.slice(1),
  })),
  network: {
    publicUrl: "https://reviews.example.com",
    serverIp: "",
    domains: [],
    managedHttps: true,
  },
};
let mode = "ready";
let failLogs = false;
let empty = false;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/assets/")) {
      const name = url.pathname.slice(8);
      if (!/^(?:avatars\/)?[a-zA-Z0-9_.-]+$/.test(name)) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader(
        "Content-Type",
        name.endsWith("css")
          ? "text/css"
          : name.endsWith("js")
            ? "text/javascript"
            : name.endsWith("woff2")
              ? "font/woff2"
              : name.endsWith("png")
                ? "image/png"
                : "image/webp",
      );
      res.end(await readFile(new URL(name, assets)));
      return;
    }
    if (!url.pathname.startsWith("/api/")) {
      res.setHeader("Content-Type", "text/html");
      res.end(consolePage());
      return;
    }
    res.setHeader("Content-Type", "application/json");
    let response;
    if (url.pathname === "/api/session")
      response = {
        hasOwner: true,
        authenticated: mode !== "auth",
        user: { id: "owner", email: "owner@example.com", orgId: "acme" },
        csrfToken: "ui-fixture",
        setup:
          mode === "onboarding"
            ? { ...complete, complete: false, githubConfigured: false }
            : complete,
        bootstrapClaimed: false,
      };
    else if (url.pathname === "/api/setup")
      response =
        mode === "onboarding"
          ? { ...setup, setup: { ...complete, complete: false, githubConfigured: false } }
          : setup;
    else if (url.pathname === "/api/repositories")
      response = { repositories: empty ? [] : repositories };
    else if (url.pathname === "/api/reviews") response = { reviews: empty ? [] : reviews };
    else if (url.pathname === "/api/findings") response = { findings: empty ? [] : findings };
    else if (url.pathname === "/api/activity") {
      if (failLogs) {
        res.writeHead(503);
        res.end(JSON.stringify({ error: "Worker log service is temporarily unavailable." }));
        return;
      }
      response = { activity: empty ? [] : activity };
    } else if (url.pathname.endsWith("/tree"))
      response = {
        path: "",
        kind: "directory",
        entries: [
          { name: "src", path: "src", kind: "directory" },
          { name: "package.json", path: "package.json", kind: "file" },
        ],
      };
    else if (url.pathname === "/api/dashboard")
      response = {
        kpis: {
          publishedReviews: empty ? 0 : 128,
          completionRate: empty ? null : 0.96,
          p95LatencySeconds: empty ? null : 86,
          publishedFindings: empty ? 0 : 42,
          activeRepositories: empty ? 0 : 2,
          enabledRepositories: 3,
          inputTokens: 842000,
          outputTokens: 46000,
          usageCoverage: 1,
        },
        dailyReviews: empty
          ? []
          : Array.from({ length: Number(url.searchParams.get("days")) || 7 }, (_, index) => ({
              day: new Date(now - index * 86400000).toISOString().slice(0, 10),
              received: 14 + index * 2,
              completed: 12 + index * 2,
            })),
        severityDistribution: [
          { severity: "high", count: 8 },
          { severity: "medium", count: 21 },
          { severity: "low", count: 13 },
        ],
        queue: [
          { status: "running", count: 2 },
          { status: "queued", count: 3 },
        ],
        recentRuns: empty ? [] : reviews,
        days: Number(url.searchParams.get("days")) || 7,
        asOf: now.toISOString(),
        usageNote: "",
      };
    else
      response = {
        models: [
          {
            id: "fixture-model",
            name: "Fixture model",
            api: "anthropic-messages",
            contextWindow: 200000,
            maxTokens: 8192,
          },
        ],
      };
    res.end(JSON.stringify(response));
  } catch {
    res.writeHead(500).end();
  }
});
let chrome, ws;
try {
  await mkdir(output, { recursive: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const profile = `/private/tmp/strivon-ui-${randomUUID()}`;
  await mkdir(profile);
  chrome = spawn(
    process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      "--headless",
      "--disable-gpu",
      "--disable-background-networking",
      "--no-first-run",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let port;
  for (let index = 0; index < 100; index++) {
    try {
      port = Number((await readFile(`${profile}/DevToolsActivePort`, "utf8")).split("\n")[0]);
      if (port) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(port, "Chrome must start");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  ws = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let serial = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown")
      errors.push(
        message.params.exceptionDetails.exception?.description ||
          message.params.exceptionDetails.text,
      );
    if (pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails)
      throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  };
  const wait = async (expression) => {
    for (let index = 0; index < 100; index++) {
      if (await evaluate(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error(
      `Timed out: ${expression}\n${await evaluate("document.body.innerText.slice(0, 1500)")}`,
    );
  };
  const clickText = async (text) =>
    evaluate(
      `Array.from(document.querySelectorAll('button,a')).find(el=>el.textContent.trim()===${JSON.stringify(text)})?.click()`,
    );
  const search = async (id, value) =>
    evaluate(
      `{const el=document.getElementById(${JSON.stringify(id)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));}`,
    );
  const capture = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await writeFile(new URL(`${name}.png`, output), Buffer.from(shot.data, "base64"));
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const [width, height] of [
    [1024, 768],
    [1280, 720],
    [1366, 768],
    [1440, 900],
  ]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send("Page.navigate", { url: `${base}/#dashboard` });
    await wait("!!document.querySelector('.strivon-feed-event')");
    await wait(
      "Array.from(document.images).some(img => img.src.includes('/assets/avatars/') && img.naturalWidth > 0)",
    );
    await capture(`dashboard-fit-${width}`);
    const layout = await evaluate(`(() => {
      const footer = document.querySelector('.strivon-dashboard-updated');
      const reviews = document.querySelector('.strivon-review-summary');
      const table = reviews.querySelector('table');
      const scrolls = [reviews, ...reviews.querySelectorAll('*')].filter(el => el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1);
      const verticalScrolls = [];
      for (let el = footer.parentElement; el; el = el.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight && el.scrollHeight > el.clientHeight + 1) verticalScrolls.push(el.id || el.tagName);
      }
      return { bottom: footer.getBoundingClientRect().bottom, width: innerWidth, tableVisible: Boolean(table.getClientRects().length), reviewScrolls: scrolls.length, verticalScrolls };
    })()`);
    assert.ok(
      layout.bottom <= height && layout.verticalScrolls.length === 0,
      `Dashboard fits ${width}×${height}: ${JSON.stringify(layout)}`,
    );
    assert.equal(layout.reviewScrolls, 0, `Recent reviews has no horizontal scroll at ${width}`);
  }
  for (const width of [1440, 768, 375]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1050,
      deviceScaleFactor: 1,
      mobile: width === 375,
    });
    for (const route of [
      "dashboard",
      "repositories",
      "reviews",
      "findings",
      "activity",
      "settings",
    ]) {
      await send("Page.navigate", { url: `${base}/#${route}` });
      await wait("!!document.querySelector('#page-title')");
      await wait("!document.body.innerText.includes('Loading')");
      assert.equal(
        await evaluate("document.documentElement.scrollWidth>innerWidth"),
        false,
        `${route} overflow at ${width}`,
      );
      await capture(`${route}-${width}`);
      if (route === "dashboard") {
        assert.ok(
          await evaluate(
            "Array.from(document.querySelectorAll('.strivon-axis-label')).every(el=>{const svg=el.ownerSVGElement;return parseFloat(getComputedStyle(el).fontSize)*svg.clientWidth/svg.viewBox.baseVal.width>=11})",
          ),
          `Chart labels remain readable at ${width}px`,
        );
      }
    }
    console.log(`All six screens render without page overflow at ${width}px`);
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: `${base}/#dashboard` });
  await wait(
    "!!document.querySelector('.strivon-summary-hero') && !!document.querySelector('.strivon-feed-event button')",
  );
  assert.equal(
    await evaluate("document.querySelector('.strivon-hero-value').textContent"),
    "128",
    "Summary uses API metrics",
  );
  await evaluate("document.querySelectorAll('.strivon-volume-svg g[tabindex]')[4].focus()");
  await wait("!!document.querySelector('.strivon-chart-tooltip')");
  assert.ok(
    await evaluate(
      "document.querySelector('.strivon-chart-tooltip').textContent.includes('18') && document.querySelector('.strivon-chart-tooltip').textContent.includes('16')",
    ),
    "Chart tooltip shows the focused day's real counts",
  );
  await capture("dashboard-chart-detail");
  await clickText("30 days");
  await wait("document.querySelectorAll('.strivon-volume-svg g[tabindex]').length===30");
  await capture("dashboard-30-days");
  await evaluate("document.querySelector('.strivon-feed-event button').click()");
  await wait("document.querySelector('#activity-query')?.value==='run-0-abcdef12'");
  await evaluate("document.querySelector('#workspace-search').click()");
  await wait("!!document.querySelector('#workspace-query')");
  await search("workspace-query", "worker");
  await clickText("Search repositories for “worker”");
  await wait("document.querySelector('#repository-query')?.value==='worker'");
  assert.ok(
    await evaluate(
      "document.querySelector('#page-content').innerText.includes('1 of 3 repositories')",
    ),
    "Workspace search filters repositories",
  );
  await evaluate("document.querySelector('#workspace-search').click()");
  await wait("!!document.querySelector('#workspace-query')");
  await search("workspace-query", "core");
  await clickText("Search repositories for “core”");
  await wait("document.querySelector('#repository-query')?.value==='core'");
  assert.ok(
    await evaluate(
      "document.querySelector('#page-content').innerText.includes('1 of 3 repositories')",
    ),
    "Workspace search reapplies on the current route",
  );
  console.log(
    "Concept 05: live summary, keyboard chart tooltips, 30-day range, activity deep links and workspace search passed",
  );
  await send("Emulation.setDeviceMetricsOverride", {
    width: 375,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await send("Page.navigate", { url: `${base}/#dashboard` });
  await wait("document.querySelectorAll('.strivon-volume-svg g[tabindex]').length===7");
  await evaluate("document.querySelector('.strivon-volume-svg').scrollIntoView({block:'center'})");
  const tapPoint = await evaluate(
    "(()=>{const r=document.querySelectorAll('.strivon-chart-hit')[3].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()",
  );
  await send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: tapPoint.x, y: tapPoint.y }],
  });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await wait("!!document.querySelector('.strivon-chart-tooltip')");
  await capture("dashboard-touch-detail-375");
  console.log("Chart touch interaction passed");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1536,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: `${base}/#dashboard` });
  await wait(
    "!!document.querySelector('.strivon-summary-hero') && !!document.querySelector('.strivon-feed-event')",
  );
  await evaluate("document.activeElement?.blur()");
  const hoverPoint = await evaluate(
    "(()=>{const r=document.querySelectorAll('.strivon-chart-hit')[4].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()",
  );
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hoverPoint.x, y: hoverPoint.y });
  await wait("!!document.querySelector('.strivon-chart-tooltip')");
  await capture("dashboard-concept-05");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: `${base}/#activity` });
  await wait("!!document.querySelector('#activity-query')");
  await search("activity-query", "unconfirmed");
  await wait(
    "document.querySelector('#page-content')?.innerText.includes('9 of 9 matching events')",
  );
  assert.ok(
    await evaluate("location.search.includes('logs-q=unconfirmed')"),
    "Log query persists in URL",
  );
  await send("Page.reload");
  await wait(
    "document.querySelector('#page-content')?.innerText.includes('9 of 9 matching events')",
  );
  await capture("logs-filtered");
  await clickText("Publication unconfirmed");
  await wait("document.body.innerText.includes('Run history')");
  await capture("log-inspector");
  assert.ok(
    await evaluate(
      "Array.from(document.querySelectorAll('[role=dialog]')).every(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1})",
    ),
    "Inspector content fits the viewport",
  );
  await send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await wait("!document.body.innerText.includes('Run history')");
  await search("activity-query", "no-such-event");
  await wait("document.body.innerText.includes('No events match these filters')");
  await clickText("Clear filters");
  await wait("document.querySelector('#page-content')?.innerText.includes('50 of 65 events')");
  await clickText("Show 15 more events");
  await wait("document.querySelector('#page-content')?.innerText.includes('65 of 65 events')");
  failLogs = true;
  await clickText("Refresh logs");
  await wait("document.body.innerText.includes('Couldn’t refresh logs')");
  assert.ok(
    await evaluate(
      "document.querySelector('#page-content')?.innerText.includes('65 of 65 events')",
    ),
    "Refresh failure preserves loaded logs",
  );
  await capture("logs-refresh-error");
  await send("Page.reload");
  await wait("document.body.innerText.includes('Couldn’t load activity')");
  await capture("logs-initial-error");
  failLogs = false;
  await clickText("Try again");
  await wait("document.querySelector('#page-content')?.innerText.includes('50 of 65 events')");
  console.log(
    "Log search, empty search, clear filters, pagination, inspector, Escape and refresh recovery passed",
  );
  await send("Page.navigate", { url: `${base}/#settings` });
  await wait("!!document.querySelector('#provider-search')");
  for (const tab of ["github", "repositories", "domains", "account"]) {
    await evaluate(`document.querySelector('[data-settings-tab=${tab}]').click()`);
    await wait("!document.body.innerText.includes('Loading')");
    await capture(`settings-${tab}`);
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 375,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: true,
  });
  for (const tab of ["github", "repositories", "domains", "account"]) {
    await evaluate(`document.querySelector('[data-settings-tab=${tab}]').click()`);
    await wait("!document.body.innerText.includes('Loading')");
    assert.equal(
      await evaluate("document.documentElement.scrollWidth>innerWidth"),
      false,
      `Mobile settings ${tab} overflow`,
    );
    await capture(`settings-${tab}-375`);
  }
  await send("Page.navigate", { url: `${base}/#activity` });
  await wait("!!document.querySelector('#activity-query')");
  await clickText("Review completed");
  await wait("document.body.innerText.includes('Run history')");
  await capture("log-inspector-375");
  assert.ok(
    await evaluate(
      "Array.from(document.querySelectorAll('[role=dialog]')).every(el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1})",
    ),
    "Mobile inspector content fits the viewport",
  );
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  });
  empty = true;
  for (const route of ["dashboard", "repositories", "reviews", "findings", "activity"]) {
    await send("Page.navigate", { url: `${base}/#${route}` });
    await wait("!!document.querySelector('#page-title')");
    await wait("!document.body.innerText.includes('Loading')");
    await capture(`${route}-empty`);
  }
  empty = false;
  for (const state of ["auth", "onboarding"]) {
    mode = state;
    await send("Emulation.setDeviceMetricsOverride", {
      width: 375,
      height: 1050,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await send("Page.navigate", { url: base });
    await wait(
      state === "auth"
        ? "!!document.querySelector('#login-form')"
        : "!!document.querySelector('#github-form')",
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth>innerWidth"),
      false,
      `${state} overflow`,
    );
    await capture(`${state}-375`);
  }
  assert.deepEqual(errors, [], "No uncaught browser exceptions");
  console.log(
    "All settings tabs, empty screens, mobile login and onboarding passed. Screenshots: output/console-redesign/",
  );
} finally {
  ws?.close();
  chrome?.kill();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
