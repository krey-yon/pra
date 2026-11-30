import fsp from "node:fs/promises";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
const root = process.cwd();
const require = createRequire(root + "/package.json");
const { Pool } = require("pg");
const { runMigrations } = await import(root + "/src/db/migrations.ts");
const { ConsoleServer } = await import(root + "/src/console/server.ts");
const databaseName = "strivon_browser_" + randomUUID().replaceAll("-", "");
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw Error("Set TEST_DATABASE_URL to an isolated PostgreSQL test server.");
const admin = new Pool({ connectionString: databaseUrl });
let pool,
  server,
  chrome,
  created = false;
const profile = "/private/tmp/strivon-console-e2e-" + randomUUID();
const bootstrap = randomBytes(32).toString("hex"),
  encryptionKey = randomBytes(32).toString("hex");
const password = randomBytes(20).toString("hex");
const services = {
  github: async () => ({
    appId: "42",
    installationId: 10,
    installUrl: "https://github.com/apps/fixture/installations/new",
    installations: [{ id: 10, account: "fixture" }],
    repositories: [
      {
        githubId: "123",
        installationId: 10,
        owner: "fixture",
        name: "project",
        url: "https://github.com/fixture/project",
        private: true,
        defaultBranch: "main",
        description: "Browser integration fixture",
        enabled: false,
      },
    ],
  }),
  testModel: async () => {},
  models: () => [
    {
      id: "fixture-model",
      name: "Fixture model",
      contextWindow: 32000,
      maxTokens: 4096,
      api: "openai-completions",
    },
  ],
  tree: async (_c, _r, path) =>
    path
      ? { path, kind: "file", content: "export const tested = true;\n" }
      : {
          path: "",
          kind: "directory",
          entries: [{ name: "index.ts", path: "index.ts", kind: "file" }],
        },
};
let ws;
try {
  await admin.query("CREATE DATABASE " + databaseName);
  created = true;
  const u = new URL(databaseUrl);
  u.pathname = "/" + databaseName;
  pool = new Pool({ connectionString: u.toString() });
  await runMigrations(pool);
  const app = new ConsoleServer(
    {
      pool,
      encryptionKey,
      bootstrapToken: bootstrap,
      webhookSecret: randomBytes(32).toString("hex"),
    },
    services,
  );
  server = createServer((req, res) => {
    void app
      .handle(req, res)
      .then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end("not found");
        }
      })
      .catch(() => {
        res.writeHead(500);
        res.end("test failed");
      });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port,
    base = "http://127.0.0.1:" + port;
  await fsp.mkdir(profile, { mode: 0o700 });
  chrome = spawn(
    process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      "--headless",
      "--disable-gpu",
      "--disable-background-networking",
      "--no-first-run",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--window-size=1440,1100",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let debugPort;
  for (let i = 0; i < 100; i++) {
    try {
      debugPort = Number(
        (await fsp.readFile(profile + "/DevToolsActivePort", "utf8")).split("\n")[0],
      );
      if (debugPort) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!debugPort) throw Error("headless browser did not start");
  const targets = await (await fetch("http://127.0.0.1:" + debugPort + "/json")).json();
  ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let serial = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(Error(m.error.message));
      else p.resolve(m.result);
    }
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
    return r.result?.value;
  }
  async function waitFor(expression, label) {
    for (let i = 0; i < 200; i++) {
      if (await evaluate(expression)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    const message = await evaluate(
      "document.querySelector('[role=alert]')?.textContent||document.body.innerText.slice(0,1200)",
    );
    throw Error(label + ": " + message);
  }
  async function fill(id, value) {
    await evaluate(
      "document.getElementById(" + JSON.stringify(id) + ").value=" + JSON.stringify(value),
    );
  }
  await fsp.mkdir(root + "/output/console-checks", { recursive: true });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: base + "/#setup=" + bootstrap });
  await waitFor(
    "!!document.querySelector('#create-account-form:not([hidden])') && !document.querySelector('#account-submit').disabled",
    "create-account form",
  );
  await fill("email", "owner@example.test");
  await fill("password", password);
  await evaluate("document.querySelector('#create-account-form').requestSubmit()");
  await waitFor("!!document.querySelector('#github-form')", "GitHub onboarding");
  console.log("Browser: account created → GitHub step");
  await fill("github-app-id", "42");
  await fill("github-private-key", "browser-fixture-private-key");
  await evaluate("document.querySelector('#github-form').requestSubmit()");
  await waitFor(
    "!!document.querySelector('#provider-form') && !!document.querySelector('#model-choice') && !document.querySelector('#provider-submit').disabled",
    "provider onboarding",
  );
  console.log("Browser: GitHub saved → provider/model step");
  await fill("model-choice", "fixture-model");
  await fill("model-api-key", "browser-fixture-api-key");
  await evaluate("document.querySelector('#provider-form').requestSubmit()");
  await waitFor("!!document.querySelector('#repositories-form')", "repository selection");
  await evaluate(
    "document.querySelector('input[name=repository]').checked=true;document.querySelector('#repositories-form').requestSubmit()",
  );
  await waitFor(
    "!!document.querySelector('#page-content') && document.body.innerText.includes('Dashboard')",
    "dashboard",
  );
  const session = await evaluate(
    "fetch('/api/session').then(r=>r.json()).then(j=>({authenticated:j.authenticated,complete:j.setup.complete}))",
  );
  if (!session.authenticated || !session.complete) throw Error("setup was not durably completed");
  console.log("Browser: provider tested → repository enabled → real dashboard");
  const image = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await fsp.writeFile(
    root + "/output/console-checks/dashboard-desktop.png",
    Buffer.from(image.data, "base64"),
  );
  await send("Page.reload");
  await waitFor("!!document.querySelector('#page-content')", "persisted dashboard after reload");
  console.log("Browser: completed setup and session survive reload");
  for (const width of [768, 375]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: width === 375,
    });
    await new Promise((r) => setTimeout(r, 150));
    if (await evaluate("document.documentElement.scrollWidth>innerWidth"))
      throw Error("Dashboard overflows at " + width);
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fsp.writeFile(
      root + "/output/console-checks/dashboard-" + width + ".png",
      Buffer.from(shot.data, "base64"),
    );
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evaluate("document.querySelector('[data-route=settings]').click()");
  await waitFor("!!document.querySelector('#provider-search')", "model settings");
  await evaluate("document.querySelector('[data-provider=groq]').click()");
  await waitFor(
    "document.querySelector('#model-provider')?.value==='groq' && !document.querySelector('#provider-submit').disabled",
    "Groq catalog selection",
  );
  await fill("model-api-key", "browser-fixture-api-key");
  await evaluate("document.querySelector('#provider-form').requestSubmit()");
  await waitFor(
    "document.querySelectorAll('.connection-row').length===2",
    "saved multiple connections",
  );
  await evaluate("document.querySelector('[data-use-connection]').click()");
  await waitFor(
    "document.querySelectorAll('.connection-row').length===2 && document.querySelector('.connection-row').innerText.includes('Active model')",
    "active connection switch",
  );
  await evaluate("scrollTo(0,0)");
  const modelShot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await fsp.writeFile(
    root + "/output/console-checks/models-desktop.png",
    Buffer.from(modelShot.data, "base64"),
  );
  for (const width of [768, 375]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: width === 375,
    });
    await evaluate("scrollTo(0,0)");
    if (await evaluate("document.documentElement.scrollWidth>innerWidth"))
      throw Error("Settings overflows at " + width);
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fsp.writeFile(
      root + "/output/console-checks/models-" + width + ".png",
      Buffer.from(shot.data, "base64"),
    );
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evaluate("document.querySelector('[data-settings-tab=domains]').click()");
  await waitFor("!!document.querySelector('#network-form')", "domains settings");
  await fill("public-url", "https://reviews.example.com");
  await fill("server-ip", "8.8.8.8");
  await evaluate("document.querySelector('#network-form').requestSubmit()");
  await waitFor(
    "document.querySelector('#network-error')?.classList.contains('success')",
    "persisted domain",
  );
  const network = await evaluate("fetch('/api/setup').then(r=>r.json()).then(j=>j.network)");
  if (network.publicUrl !== "https://reviews.example.com") throw Error("domain not saved");
  await evaluate("scrollTo(0,0)");
  const domainShot = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await fsp.writeFile(
    root + "/output/console-checks/domains-desktop.png",
    Buffer.from(domainShot.data, "base64"),
  );
  await evaluate("document.querySelector('[data-route=reviews]').click()");
  await waitFor("!!document.querySelector('#list-query')", "review filters");
  await fill("list-query", "none");
  await evaluate("document.querySelector('#list-query').dispatchEvent(new Event('input'))");
  if (!(await evaluate("location.search.includes('reviews-q=none')")))
    throw Error("filter not persisted in URL");
  await evaluate("document.querySelector('[data-route=findings]').click()");
  await waitFor("!!document.querySelector('#list-status')", "finding filters");
  console.log(
    "Browser: saved provider connections, active selection, domain UI, URL filters and responsive layouts passed",
  );
  const logoutSelector = await evaluate(
    "document.querySelector('#logout')?'#logout':document.querySelector('[data-action=logout]')?'[data-action=logout]':null",
  );
  if (!logoutSelector) throw Error("logout control missing");
  await evaluate("document.querySelector(" + JSON.stringify(logoutSelector) + ").click()");
  await waitFor("!!document.querySelector('#login-form')", "login after logout");
  await fill("email", "owner@example.test");
  await fill("password", password);
  await evaluate("document.querySelector('#login-form').requestSubmit()");
  await waitFor("!!document.querySelector('#page-content')", "dashboard after login");
  console.log("Browser: logout → email/password login → dashboard");
  const setup = await evaluate("fetch('/api/setup').then(r=>r.json())");
  if (
    JSON.stringify(setup).includes("browser-fixture-api-key") ||
    JSON.stringify(setup).includes("browser-fixture-private-key")
  )
    throw Error("secret leaked into setup response");
  console.log(
    "Browser flow passed; connector responses were isolated test fixtures, credentials encrypted, no live external calls",
  );
} finally {
  ws?.close();
  chrome?.kill();
  if (server) server.closeAllConnections();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end();
  if (created) {
    for (let i = 0; i < 100; i++) {
      const r = await admin.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",
        [databaseName],
      );
      if (!r.rows[0].n) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await admin.query("DROP DATABASE " + databaseName);
  }
  await admin.end();
}
