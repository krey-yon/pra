import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { runMigrations } from "../db/migrations.ts";
import { AuthService } from "./auth.ts";
import { ConsoleStore } from "./store.ts";
import { rootKey, decryptValue, encryptValue } from "./crypto.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)("console identity and encrypted configuration", () => {
  let admin: Pool, pool: Pool, auth: AuthService, store: ConsoleStore;
  const name = `strivon_identity_${randomUUID().replaceAll("-", "")}`;
  let created = false;
  const key = randomBytes(32).toString("hex"),
    bootstrap = randomBytes(32).toString("hex");
  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
    await admin.query(`CREATE DATABASE ${name}`);
    created = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${name}`;
    pool = new Pool({ connectionString: url.toString(), max: 10, connectionTimeoutMillis: 5000 });
  });
  beforeEach(async () => {
    await pool.query("DROP SCHEMA IF EXISTS strivon CASCADE");
    await runMigrations(pool);
    auth = new AuthService(pool, { encryptionKey: key, bootstrapToken: bootstrap });
    store = new ConsoleStore(pool, key);
  });
  afterAll(async () => {
    try {
      await pool?.end();
      if (created) {
        for (let i = 0; i < 100; i++) {
          const count = await admin.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",
            [name],
          );
          if (count.rows[0].n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        await admin.query(`DROP DATABASE ${name}`);
      }
    } finally {
      await admin?.end();
    }
  });
  async function owner() {
    const claim = await auth.claimBootstrap(bootstrap);
    return auth.register({ email: "Owner@Example.com", password: "fixture-password-123", claim });
  }
  test("bootstrap is required; exactly one racing account creation commits", async () => {
    await expect(auth.claimBootstrap("wrong")).rejects.toMatchObject({ code: "invalid_bootstrap" });
    const a = await auth.claimBootstrap(bootstrap),
      b = await auth.claimBootstrap(bootstrap);
    expect(await auth.validBootstrapClaim(a)).toBe(true);
    const results = await Promise.allSettled([
      auth.register({ email: "one@example.com", password: "fixture-password-123", claim: a }),
      auth.register({ email: "two@example.com", password: "fixture-password-123", claim: b }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await pool.query("SELECT 1 FROM strivon.console_user")).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM strivon.organization")).rowCount).toBe(1);
    expect(await auth.validBootstrapClaim(a)).toBe(false);
    await expect(auth.claimBootstrap(bootstrap)).rejects.toMatchObject({
      code: "registration_closed",
    });
  });
  test("passwords and sessions are hashed; login normalizes email; logout and expiry revoke access", async () => {
    const first = await owner();
    const row = (await pool.query("SELECT password_hash FROM strivon.console_user")).rows[0];
    expect(row.password_hash).toMatch(/^scrypt:32768:8:1:/);
    expect(row.password_hash).not.toContain("fixture-password");
    expect(
      (await pool.query("SELECT token_hash FROM strivon.console_session")).rows[0].token_hash,
    ).not.toBe(first.sessionToken);
    expect(await auth.authenticate(first.sessionToken)).toEqual({
      user: first.user,
      csrfToken: first.csrfToken,
    });
    const second = await auth.login({
      email: " OWNER@example.COM ",
      password: "fixture-password-123",
    });
    expect(second.sessionToken).not.toBe(first.sessionToken);
    expect(second.csrfToken).not.toBe(first.csrfToken);
    await auth.logout(first.sessionToken);
    expect(await auth.authenticate(first.sessionToken)).toBeNull();
    await pool.query(
      "UPDATE strivon.console_session SET expires_at=clock_timestamp()-interval '1 second'",
    );
    expect(await auth.authenticate(second.sessionToken)).toBeNull();
    await expect(
      auth.login({ email: "other@example.com", password: "wrong" }),
    ).rejects.toMatchObject({ code: "invalid_login", message: "email or password is incorrect" });
  });
  test("persistent sessions last 30 days and slide on visit while non-remembered stay 12h", async () => {
    const remembered = await owner();
    expect(remembered.sessionMaxAge).toBe(30 * 24 * 3600);
    // Newly created persistent session does not rewrite DB within the first day
    expect(await auth.refreshPersistentSession(remembered.sessionToken)).toBeNull();
    // Simulate a session older than 1 day; visiting /api/session extends it back to 30 days
    await pool.query(
      "UPDATE strivon.console_session SET created_at=created_at-interval '3 days', expires_at=clock_timestamp()+interval '27 days'",
    );
    expect(await auth.refreshPersistentSession(remembered.sessionToken)).toBe(30 * 24 * 3600);

    const shortLived = await auth.login({
      email: "owner@example.com",
      password: "fixture-password-123",
      remember: false,
    });
    expect(shortLived.sessionMaxAge).toBe(12 * 3600);
    expect(await auth.refreshPersistentSession(shortLived.sessionToken)).toBeNull();
  });
  test("expired bootstrap claims cannot create accounts and repeated guesses are rate limited", async () => {
    const claim = await auth.claimBootstrap(bootstrap);
    await pool.query(
      "UPDATE strivon.bootstrap_claim SET expires_at=clock_timestamp()-interval '1 second'",
    );
    await expect(
      auth.register({ email: "owner@example.com", password: "fixture-password-123", claim }),
    ).rejects.toMatchObject({ code: "invalid_bootstrap" });
    for (let i = 0; i < 10; i++)
      await expect(auth.claimBootstrap("wrong", "192.0.2.5")).rejects.toMatchObject({
        code: "invalid_bootstrap",
      });
    await expect(auth.claimBootstrap(bootstrap, "192.0.2.5")).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(
      (await pool.query("SELECT key_hash FROM strivon.auth_rate_limit")).rows.every((row) =>
        /^[a-f0-9]{64}$/.test(row.key_hash),
      ),
    ).toBe(true);
  });
  test("connection secrets encrypt at rest, remain org-bound, and preserve setup progress", async () => {
    const account = await owner(),
      org = account.user.orgId;
    const github = {
      appId: "123",
      privateKey: "private-key-fixture",
      installationId: 7,
      webhookSecret: "webhook-fixture",
    };
    const model = { provider: "custom", modelId: "fixture", apiKey: "provider-key-fixture" };
    await store.saveGithub(org, github, true);
    await store.saveModel(org, model, true);
    const row = (
      await pool.query("SELECT github_ciphertext,model_ciphertext FROM strivon.app_configuration")
    ).rows[0];
    expect(JSON.stringify(row)).not.toContain("private-key-fixture");
    expect(JSON.stringify(row)).not.toContain("provider-key-fixture");
    expect((await store.configuration(org)).github).toEqual(github);
    await expect(store.completeSetup(org)).rejects.toMatchObject({ code: "setup_incomplete" });
    const repo = {
      githubId: "9",
      installationId: 7,
      owner: "acme",
      name: "repo",
      url: "https://github.com/acme/repo",
      private: true,
      defaultBranch: "main",
      description: null,
      enabled: true,
    };
    await store.syncRepositories(org, [repo]);
    expect((await store.repositories(org))[0].enabled).toBe(false);
    await store.selectRepositories(org, ["9"]);
    await store.completeSetup(org);
    expect((await store.runtimeConfiguration())?.completedAt).toBeTruthy();
    await store.syncRepositories(org, [{ ...repo, description: "updated" }]);
    expect((await store.repositories(org))[0].enabled).toBe(true);
    await store.saveModel(org, model, false);
    expect((await store.configuration(org)).completedAt).toBeNull();
    const other = (await pool.query("INSERT INTO strivon.organization DEFAULT VALUES RETURNING id"))
      .rows[0].id;
    await pool.query(
      "INSERT INTO strivon.app_configuration(org_id,github_ciphertext) VALUES($1,$2)",
      [other, row.github_ciphertext],
    );
    await expect(store.configuration(other)).rejects.toMatchObject({
      code: "credential_unavailable",
    });
    expect(await store.repositories(other)).toEqual([]);
    await expect(store.selectRepositories(other, ["9"])).rejects.toMatchObject({
      code: "invalid_repositories",
    });
  });
  test("a stale GitHub repository sync cannot overwrite the newer connection's repositories", async () => {
    const { user } = await owner();
    const firstVersion = await store.saveGithub(
      user.orgId,
      { appId: "1", privateKey: "key-a", installationId: 1 },
      true,
    );
    expect(firstVersion).toBe(2);
    const secondVersion = await store.saveGithub(
      user.orgId,
      { appId: "2", privateKey: "key-b", installationId: 2 },
      true,
    );
    expect(secondVersion).toBe(3);
    const secondRepo = {
      githubId: "2",
      installationId: 2,
      owner: "org-b",
      name: "current",
      url: "https://github.com/org-b/current",
      private: true,
      defaultBranch: "main",
      description: null,
      enabled: false,
    };
    await store.syncRepositories(user.orgId, [secondRepo], secondVersion);
    await expect(
      store.syncRepositories(
        user.orgId,
        [
          {
            ...secondRepo,
            githubId: "1",
            installationId: 1,
            owner: "org-a",
            name: "stale",
            url: "https://github.com/org-a/stale",
          },
        ],
        firstVersion,
      ),
    ).rejects.toMatchObject({ code: "configuration_conflict" });
    expect(await store.repositories(user.orgId)).toEqual([
      { ...secondRepo, approvalMode: "forks" },
    ]);
    expect((await store.configuration(user.orgId)).github?.appId).toBe("2");
    expect((await store.configuration(user.orgId)).version).toBe(4);
  });
  test("a changed installation disables earlier repositories and unknown selections are rejected", async () => {
    const { user } = await owner();
    await store.saveGithub(user.orgId, { appId: "1", privateKey: "key", installationId: 1 }, true);
    await store.syncRepositories(user.orgId, [
      {
        githubId: "1",
        installationId: 1,
        owner: "org",
        name: "repo",
        url: "https://github.com/org/repo",
        private: false,
        defaultBranch: "main",
        description: null,
        enabled: false,
      },
    ]);
    await store.selectRepositories(user.orgId, ["1"]);
    await store.saveModel(
      user.orgId,
      { provider: "custom", modelId: "fixture", apiKey: "fixture-key" },
      true,
    );
    await store.completeSetup(user.orgId);
    expect((await store.configuration(user.orgId)).completedAt).toBeTruthy();
    await store.saveGithub(user.orgId, { appId: "1", privateKey: "key", installationId: 2 }, true);
    expect((await store.repositories(user.orgId))[0].enabled).toBe(false);
    expect((await store.configuration(user.orgId)).completedAt).toBeNull();
    await expect(store.selectRepositories(user.orgId, ["1"])).rejects.toMatchObject({
      code: "invalid_repositories",
    });
    await expect(store.selectRepositories(user.orgId, ["unknown"])).rejects.toMatchObject({
      code: "invalid_repositories",
    });
    await expect(
      store.saveGithub(user.orgId, { appId: "1", privateKey: "key", installationId: 0 }, true),
    ).rejects.toMatchObject({ code: "invalid_configuration" });
  });
});

testOutsideDatabase();
function testOutsideDatabase() {
  test("AES-GCM ciphertext rejects tampering, wrong slot and wrong organization", () => {
    const key = rootKey(randomBytes(32).toString("hex"));
    const encrypted = encryptValue(key, "org1", "github", { privateKey: "secret" });
    expect(decryptValue(key, "org1", "github", encrypted)).toEqual({ privateKey: "secret" });
    expect(() => decryptValue(key, "org2", "github", encrypted)).toThrow("could not be decrypted");
    expect(() => decryptValue(key, "org1", "model", encrypted)).toThrow("could not be decrypted");
    const changed = JSON.parse(encrypted);
    changed.ciphertext = Buffer.from("tampered").toString("base64");
    expect(() => decryptValue(key, "org1", "github", JSON.stringify(changed))).toThrow(
      "could not be decrypted",
    );
  });
}
