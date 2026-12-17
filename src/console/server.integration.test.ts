import { createServer, request, type Server } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { runMigrations } from "../db/migrations.ts";
import { ConsoleServer } from "./server.ts";
import type { ConnectionServices } from "./types.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)(
  "real account → encrypted onboarding → repository selection → scoped live console",
  () => {
    let admin: Pool,
      pool: Pool,
      http: Server,
      base: string,
      created = false;
    const name = `strivon_console_api_${randomUUID().replaceAll("-", "")}`;
    const bootstrap = randomBytes(32).toString("hex"),
      key = randomBytes(32).toString("hex");
    const privateKey = "api-test-private-key",
      modelKey = "api-test-model-key";
    const cookies = new Map<string, string>();
    let csrf = "";
    let app: ConsoleServer;
    let probes = 0;
    const services: ConnectionServices = {
      github: async (input) => ({
        appId: input.appId,
        installationId: 10,
        installUrl: "https://github.com/apps/fixture/installations/new",
        installations: [{ id: 10, account: "fixture" }],
        repositories: [
          {
            githubId: "123",
            installationId: 10,
            owner: "fixture",
            name: "repo",
            url: "https://github.com/fixture/repo",
            private: true,
            defaultBranch: "main",
            description: "Actual upstream fixture",
            enabled: false,
          },
        ],
      }),
      testModel: async (input) => {
        expect(input.apiKey).toBe(modelKey);
        probes++;
      },
      models: () => [
        {
          id: "fixture-model",
          name: "Fixture model",
          api: "openai-completions",
          contextWindow: 32000,
          maxTokens: 4096,
        },
      ],
      tree: async (_c, repo, path) => ({
        path,
        kind: "directory",
        entries: [{ name: "index.ts", path: "index.ts", kind: "file" }],
      }),
    };
    beforeAll(async () => {
      admin = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
      await admin.query(`CREATE DATABASE ${name}`);
      created = true;
      const url = new URL(databaseUrl!);
      url.pathname = `/${name}`;
      pool = new Pool({ connectionString: url.toString() });
      await runMigrations(pool);
      app = new ConsoleServer(
        {
          pool,
          encryptionKey: key,
          bootstrapToken: bootstrap,
          webhookSecret: "fixture-webhook-secret",
        },
        services,
      );
      http = createServer((req, res) => {
        void app
          .handle(req, res)
          .then((handled) => {
            if (!handled) {
              res.writeHead(404);
              res.end();
            }
          })
          .catch(() => {
            res.writeHead(500);
            res.end();
          });
      });
      await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
      const address = http.address();
      if (!address || typeof address === "string") throw Error("serveraddress");
      base = `http://127.0.0.1:${address.port}`;
    }, 15000);
    afterAll(async () => {
      if (http) {
        http.closeAllConnections();
        await new Promise<void>((resolve) => http.close(() => resolve()));
      }
      await pool?.end();
      if (created) {
        for (let n = 0; n < 100; n++) {
          const r = await admin.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",
            [name],
          );
          if (!r.rows[0].n) break;
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        await admin.query(`DROP DATABASE ${name}`);
      }
      await admin?.end();
    }, 15000);
    async function call(
      path: string,
      method = "GET",
      body?: unknown,
      extra: Record<string, string> = {},
    ) {
      const response = await fetch(base + path, {
        method,
        headers: {
          origin: base,
          "content-type": "application/json",
          cookie: [...cookies].map(([n, v]) => `${n}=${v}`).join("; "),
          ...(csrf ? { "x-csrf-token": csrf } : {}),
          ...extra,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      for (const value of response.headers.getSetCookie()) {
        const first = value.split(";")[0]!,
          at = first.indexOf("=");
        cookies.set(first.slice(0, at), first.slice(at + 1));
      }
      const data = await response.json();
      if (data.csrfToken) csrf = data.csrfToken;
      return { response, data };
    }
    async function hostStatus(host: string, path = "/api/session", origin?: string) {
      return new Promise<number>((resolve, reject) => {
        const req = request(
          base + path,
          { method: origin ? "POST" : "GET", headers: { host, ...(origin ? { origin } : {}) } },
          (res) => {
            res.resume();
            resolve(res.statusCode!);
          },
        );
        req.on("error", reject);
        req.end();
      });
    }
    test("unauthenticated APIs and non-claimed registration are denied", async () => {
      expect((await call("/api/dashboard")).response.status).toBe(401);
      const state = (await call("/api/session")).data;
      expect(state.hasOwner).toBe(false);
      expect(state.authenticated).toBe(false);
      expect(
        (
          await call("/api/register", "POST", {
            email: "owner@example.com",
            password: "a sufficiently long password",
          })
        ).response.status,
      ).toBe(401);
    });
    test("installer claim enables one actual owner account and server-side session", async () => {
      const claim = await call("/api/bootstrap/claim", "POST", { token: bootstrap });
      expect(claim.response.status).toBe(200);
      expect(claim.response.headers.get("set-cookie")).toContain("HttpOnly");
      const register = await call("/api/register", "POST", {
        email: "Owner@example.com",
        password: "a sufficiently long password",
      });
      expect(register.response.status).toBe(200);
      expect(register.data.authenticated).toBe(true);
      expect(register.data.user.email).toBe("owner@example.com");
      expect(csrf).toBeTruthy();
      expect(
        (
          await call("/api/register", "POST", {
            email: "other@example.com",
            password: "another strong password",
          })
        ).response.status,
      ).toBe(409);
    });
    test("CSRF and cross-origin writes cannot change settings", async () => {
      expect(
        (await call("/api/repositories", "POST", { ids: [] }, { "x-csrf-token": "wrong" })).response
          .status,
      ).toBe(403);
      expect(
        (
          await call(
            "/api/repositories",
            "POST",
            { ids: [] },
            { origin: "https://attacker.example" },
          )
        ).response.status,
      ).toBe(403);
    });
    test("tested connections persist encrypted and keys never appear in read APIs", async () => {
      const github = await call("/api/setup/github", "POST", { appId: "1", privateKey });
      expect(github.response.status).toBe(200);
      expect(github.data.repositories[0].name).toBe("repo");
      const provider = await call("/api/setup/provider", "POST", {
        provider: "openai",
        modelId: "fixture-model",
        apiKey: modelKey,
      });
      expect(provider.response.status).toBe(200);
      expect(probes).toBe(1);
      const setup = (await call("/api/setup")).data;
      expect(setup.setup.githubConfigured).toBe(true);
      expect(setup.setup.providerConfigured).toBe(true);
      expect(setup.github.hasPrivateKey).toBe(true);
      expect(setup.provider.hasApiKey).toBe(true);
      expect(JSON.stringify(setup)).not.toContain(privateKey);
      expect(JSON.stringify(setup)).not.toContain(modelKey);
      const encrypted = await pool.query(
        "SELECT github_ciphertext,model_ciphertext FROM strivon.app_configuration",
      );
      expect(JSON.stringify(encrypted.rows)).not.toContain(privateKey);
      expect(JSON.stringify(encrypted.rows)).not.toContain(modelKey);
      expect((await call("/api/setup/complete", "POST", {})).response.status).toBe(400);
      expect((await call("/api/repositories", "POST", { ids: ["999"] })).response.status).toBe(400);
      expect((await call("/api/repositories", "POST", { ids: ["123"] })).response.status).toBe(200);
      expect((await call("/api/setup/complete", "POST", {})).response.status).toBe(200);
      expect((await call("/api/session")).data.setup.complete).toBe(true);
    });
    test("saved model connections retain encrypted keys and can be switched and removed", async () => {
      await pool.query("UPDATE strivon.model_connection SET provider='legacy',model_id='legacy'");
      const save = await call("/api/setup/provider", "POST", {
        provider: "groq",
        modelId: "another-model",
        apiKey: modelKey,
      });
      expect(save.response.status).toBe(200);
      const setup = (await call("/api/setup")).data;
      expect(setup.connections).toHaveLength(2);
      expect(JSON.stringify(setup.connections)).not.toContain(modelKey);
      const first = setup.connections.find((c: { provider: string }) => c.provider === "openai");
      const active = setup.connections.find((c: { active: boolean }) => c.active);
      expect(
        (await call("/api/connections/remove", "POST", { id: active.id })).response.status,
      ).toBe(400);
      expect(
        (await call("/api/connections/activate", "POST", { id: first.id })).response.status,
      ).toBe(200);
      expect(
        (await call("/api/connections/remove", "POST", { id: active.id })).response.status,
      ).toBe(200);
      expect((await call("/api/setup")).data.provider.provider).toBe("openai");
    });
    test("domain settings survive a server restart, constrain TLS, and preserve local recovery", async () => {
      expect(
        (
          await call("/api/settings/network", "POST", {
            publicUrl: "http://unsafe.example.com",
            domains: [],
            serverIp: "",
          })
        ).response.status,
      ).toBe(400);
      expect(
        (
          await call(
            "/api/settings/network",
            "POST",
            {
              publicUrl: "https://reviews.example.com",
              domains: ["pr.example.com"],
              serverIp: "8.8.8.8",
            },
            { "x-csrf-token": "wrong" },
          )
        ).response.status,
      ).toBe(403);
      expect(
        (
          await call("/api/settings/network", "POST", {
            publicUrl: "https://reviews.example.com",
            domains: ["pr.example.com"],
            serverIp: "8.8.8.8",
          })
        ).response.status,
      ).toBe(200);
      app = new ConsoleServer(
        {
          pool,
          encryptionKey: key,
          bootstrapToken: bootstrap,
          webhookSecret: "fixture-webhook-secret",
        },
        services,
      );
      expect((await call("/api/setup")).data.network.publicUrl).toBe("https://reviews.example.com");
      expect(await hostStatus("reviews.example.com")).toBe(200);
      expect(await hostStatus("attacker.example.com")).toBe(403);
      expect(
        await hostStatus("reviews.example.com", "/api/logout", "http://reviews.example.com"),
      ).toBe(403);
      expect((await fetch(base + "/internal/tls/allow?domain=reviews.example.com")).status).toBe(
        200,
      );
      expect((await fetch(base + "/internal/tls/allow?domain=attacker.example.com")).status).toBe(
        403,
      );
      expect(
        (await call("/api/settings/network", "POST", { publicUrl: "", domains: [], serverIp: "" }))
          .response.status,
      ).toBe(200);
      expect((await fetch(base + "/internal/tls/allow?domain=reviews.example.com")).status).toBe(
        403,
      );
      expect((await call("/api/session")).response.status).toBe(200);
    });
    test("fresh dashboard and codebase list use actual scoped storage without sample KPIs", async () => {
      const dashboard = (await call("/api/dashboard")).data;
      expect(dashboard.kpis.publishedReviews).toBe(0);
      expect(dashboard.kpis.completionRate).toBeNull();
      expect(dashboard.kpis.p95LatencySeconds).toBeNull();
      expect(dashboard.kpis.estimatedCostUsd).toBeNull();
      expect(dashboard.kpis.activeRepositories).toBe(0);
      expect(dashboard.kpis.enabledRepositories).toBe(1);
      expect(dashboard.recentRuns).toEqual([]);
      expect((await call("/api/repositories/123/tree")).data.entries[0].name).toBe("index.ts");
      expect((await call("/api/repositories/999/tree")).response.status).toBe(403);
      expect((await call("/api/reviews")).data.reviews).toEqual([]);
      expect((await call("/api/findings")).data.findings).toEqual([]);
      expect((await call("/api/activity")).data.activity).toEqual([]);
    });
    test("a second organization and another installation do not leak into analytics", async () => {
      const o = await pool.query("INSERT INTO strivon.organization DEFAULT VALUES RETURNING id");
      await pool.query(
        `INSERT INTO strivon.console_repository(org_id,github_id,installation_id,owner,name,url,private,default_branch,description,enabled)
      VALUES($1,'987',99,'foreign','repo','https://github.com/foreign/repo',true,'main',null,true)`,
        [o.rows[0].id],
      );
      const input = {
        sourceHost: "github.com",
        installationId: 99,
        owner: "foreign",
        repository: "repo",
        prNumber: 1,
        command: "review",
        requestedHead: "h",
        actor: null,
        question: null,
        dedupeKey: "foreign",
      };
      await pool.query(
        `INSERT INTO strivon.review_run(source_host,installation_id,owner,repository,pr_number,command,dedupe_key,input,status,output,published_at)
      VALUES('github.com',99,'foreign','repo',1,'review','foreign',$1,'completed',$2,clock_timestamp())`,
        [
          JSON.stringify(input),
          JSON.stringify({
            body: "private",
            findings: [{ path: "secret.ts", line: 1, body: "private finding", severity: "high" }],
            partial: false,
            usage: null,
          }),
        ],
      );
      expect((await call("/api/dashboard")).data.kpis.publishedReviews).toBe(0);
      expect((await call("/api/dashboard")).data.severityDistribution).toEqual([]);
      expect((await call("/api/dashboard")).data.dailyReviews).toEqual([]);
      expect((await call("/api/findings")).data.findings).toEqual([]);
    });
    test("dashboard charts aggregate actual scoped reviews and retain old pending work in queue", async () => {
      const input = {
        sourceHost: "github.com",
        installationId: 10,
        owner: "fixture",
        repository: "repo",
        prNumber: 2,
        command: "review",
        requestedHead: null,
        actor: null,
        question: null,
        dedupeKey: "chart-review",
      };
      await pool.query(
        `INSERT INTO strivon.review_run(source_host,installation_id,owner,repository,pr_number,command,dedupe_key,input,status,output,published_at) VALUES('github.com',10,'fixture','repo',2,'review','chart-review',$1,'completed',$2,clock_timestamp())`,
        [
          JSON.stringify(input),
          JSON.stringify({
            body: "Published fixture",
            findings: [{ path: "index.ts", line: 1, body: "Fixture finding", severity: "high" }],
            partial: false,
            usage: null,
          }),
        ],
      );
      await pool.query(
        `INSERT INTO strivon.review_run(source_host,installation_id,owner,repository,pr_number,command,dedupe_key,input,status,queued_at) VALUES('github.com',10,'fixture','repo',3,'review','old-held',$1,'held',clock_timestamp()-interval '60 days')`,
        [JSON.stringify({ ...input, prNumber: 3, dedupeKey: "old-held" })],
      );
      const dashboard = (await call("/api/dashboard")).data;
      expect(dashboard.kpis.publishedReviews).toBe(1);
      expect(dashboard.severityDistribution).toEqual([{ severity: "high", count: 1 }]);
      expect(dashboard.dailyReviews).toHaveLength(1);
      expect(dashboard.dailyReviews[0]).toMatchObject({ received: 1, completed: 1 });
      expect(dashboard.queue).toEqual([{ status: "held", count: 1 }]);
    });
    test("logout revokes the cookie session and login resumes completed setup", async () => {
      expect((await call("/api/logout", "POST", {})).response.status).toBe(200);
      expect((await call("/api/dashboard")).response.status).toBe(401);
      const login = await call("/api/login", "POST", {
        email: "owner@example.com",
        password: "a sufficiently long password",
      });
      expect(login.response.status).toBe(200);
      expect(login.data.setup.complete).toBe(true);
    });
    test("single-use team invitations preserve roles and protect administrative actions", async () => {
      const invite = { email: "member@example.com", role: "member" };
      const issue = async () => (await call("/api/team/invites", "POST", invite)).data.token;
      const first = await issue();
      const token = await issue();
      expect(token).toMatch(/^[a-f0-9]{64}$/);
      const stored = (await pool.query("SELECT token_hash FROM strivon.user_invite")).rows;
      expect(stored).toHaveLength(1);
      expect(stored[0].token_hash).not.toBe(token);
      const audit = (await call("/api/team/audit")).data.events;
      expect(audit).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            actor: "owner@example.com",
            action: "Invited member",
            target: invite.email,
          }),
          expect.objectContaining({ action: "Updated model" }),
        ]),
      );
      for (const secret of [privateKey, modelKey, token])
        expect(JSON.stringify(audit)).not.toContain(secret);
      const accept = (value: string) =>
        call("/api/invite/accept", "POST", {
          token: value,
          password: "valid member password",
          role: "owner",
        });
      expect((await accept(first)).response.status).toBe(400);
      expect((await accept(token)).data.user).toMatchObject(invite);
      expect((await accept(token)).response.status).toBe(400);
      expect((await call("/api/reviews")).response.status).toBe(200);
      for (const path of ["/api/setup", "/api/team/audit", "/api/system/diagnostics"])
        expect((await call(path)).response.status).toBe(403);
      for (const path of [
        "/api/team/invites",
        "/api/settings/budget",
        "/api/repositories",
        "/api/connections/remove",
        "/api/reviews/replay",
      ])
        expect((await call(path, "POST", {})).response.status).toBe(403);
    });
  },
);
