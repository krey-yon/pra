import { audit } from "./audit.ts";
import type { Pool } from "pg";
import { AppError } from "../errors/app-error.ts";
import { inTransaction } from "../db/transaction.ts";
import type { ModelConfig } from "../runtime/config.ts";
import { normalizePricing } from "../runtime/pricing.ts";
import { rootKey, encryptValue, decryptValue } from "./crypto.ts";
import type { GithubConnection, SavedConfiguration, Repository } from "./types.ts";

type ConfigurationRow = {
  org_id: string;
  version: string;
  github_ciphertext: string | null;
  model_ciphertext: string | null;
  github_tested_at: Date | null;
  model_tested_at: Date | null;
  completed_at: Date | null;
  fallback_connection_ids?: string[] | null;
  context_fallback_connection_id?: string | null;
  utility_connection_id?: string | null;
};
type RepositoryRow = {
  github_id: string;
  installation_id: string;
  owner: string;
  name: string;
  url: string;
  private: boolean;
  default_branch: string;
  description: string | null;
  enabled: boolean;
  approval_mode?: string | null;
};

/** Only host/internal code receives decrypted configurations. Public DTOs must be allowlisted. */
export class ConsoleStore {
  private readonly pool: Pool;
  private readonly key: Buffer;
  private readonly actor: string;
  constructor(pool: Pool, encryptionKey: string, actor = "System") {
    this.pool = pool;
    this.actor = actor;
    this.key = rootKey(encryptionKey);
  }
  async configuration(orgId: string): Promise<SavedConfiguration> {
    const result = await this.pool.query<ConfigurationRow>(
      "SELECT * FROM strivon.app_configuration WHERE org_id=$1",
      [orgId],
    );
    const row = result.rows[0];
    if (!row)
      throw new AppError("configuration_not_found", "instance configuration is unavailable");
    return this.mapConfiguration(row);
  }
  async runtimeConfiguration(): Promise<SavedConfiguration | null> {
    const result = await this.pool.query<ConfigurationRow>(
      `SELECT c.* FROM strivon.app_configuration c JOIN strivon.console_user u ON u.org_id=c.org_id WHERE u.role='owner' LIMIT 1`,
    );
    return result.rows[0] ? this.mapConfiguration(result.rows[0]) : null;
  }
  private mapConfiguration(row: ConfigurationRow): SavedConfiguration {
    return {
      orgId: row.org_id,
      version: Number(row.version),
      github: row.github_ciphertext
        ? decryptValue<GithubConnection>(this.key, row.org_id, "github", row.github_ciphertext)
        : null,
      model: row.model_ciphertext
        ? decryptValue<ModelConfig>(this.key, row.org_id, "model", row.model_ciphertext)
        : null,
      githubTestedAt: row.github_tested_at?.toISOString() ?? null,
      modelTestedAt: row.model_tested_at?.toISOString() ?? null,
      completedAt: row.completed_at?.toISOString() ?? null,
      fallbackConnectionIds: row.fallback_connection_ids ?? [],
      contextFallbackConnectionId: row.context_fallback_connection_id ?? null,
      utilityConnectionId: row.utility_connection_id ?? null,
    };
  }
  async saveGithub(orgId: string, value: GithubConnection, tested: boolean): Promise<number> {
    if (
      !/^\d+$/.test(value.appId) ||
      !value.privateKey ||
      value.privateKey.length > 16_384 ||
      !Number.isSafeInteger(value.installationId) ||
      value.installationId < 0 ||
      (tested && value.installationId === 0) ||
      (value.webhookSecret !== undefined &&
        (!value.webhookSecret || value.webhookSecret.length > 16_384))
    )
      throw invalidConfiguration();
    const ciphertext = encryptValue(this.key, orgId, "github", value);
    return inTransaction(this.pool, async (client) => {
      const previous = await client.query<ConfigurationRow>(
        "SELECT * FROM strivon.app_configuration WHERE org_id=$1 FOR UPDATE",
        [orgId],
      );
      const old = previous.rows[0]?.github_ciphertext
        ? decryptValue<GithubConnection>(
            this.key,
            orgId,
            "github",
            previous.rows[0].github_ciphertext,
          )
        : null;
      const sameInstallation =
        old?.appId === value.appId && old?.installationId === value.installationId;
      const changed = await client.query<{ version: string }>(
        `UPDATE strivon.app_configuration SET github_ciphertext=$2,
        github_tested_at=CASE WHEN $3 THEN clock_timestamp() ELSE NULL END,
        completed_at=CASE WHEN $3 AND $4 AND EXISTS(SELECT 1 FROM strivon.console_repository WHERE org_id=$1 AND enabled AND installation_id=$5) THEN completed_at ELSE NULL END,version=version+1,updated_at=clock_timestamp() WHERE org_id=$1 RETURNING version`,
        [orgId, ciphertext, tested, sameInstallation, value.installationId],
      );
      if (changed.rowCount !== 1) throw invalidConfiguration();
      await client.query(
        "UPDATE strivon.console_repository SET enabled=false WHERE org_id=$1 AND installation_id<>$2",
        [orgId, value.installationId],
      );
      await audit(
        client,
        orgId,
        this.actor,
        "Updated GitHub installation",
        String(value.installationId),
      );
      return Number(changed.rows[0]!.version);
    });
  }
  async saveModel(
    orgId: string,
    value: ModelConfig,
    tested: boolean,
    activationId?: string,
  ): Promise<void> {
    if (
      !value.provider ||
      value.provider.length > 300 ||
      !value.modelId ||
      value.modelId.length > 300 ||
      typeof value.apiKey !== "string" ||
      value.apiKey.length > 16_384 ||
      (!value.apiKey && !["custom", "ollama", "vllm"].includes(value.provider)) ||
      (value.pricing !== undefined && normalizePricing(value.pricing) === null)
    )
      throw invalidConfiguration();
    const ciphertext = encryptValue(this.key, orgId, "model", value);
    await inTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE strivon.app_configuration SET model_ciphertext=$2,
        model_tested_at=CASE WHEN $3 THEN clock_timestamp() ELSE NULL END,
        completed_at=CASE WHEN $3 THEN completed_at ELSE NULL END,version=version+1,updated_at=clock_timestamp() WHERE org_id=$1`,
        [orgId, ciphertext, tested],
      );
      if (result.rowCount !== 1) throw invalidConfiguration();
      const legacy = await client.query<{ id: string; ciphertext: string; tested_at: Date }>(
        "SELECT id,ciphertext,tested_at FROM strivon.model_connection WHERE org_id=$1 AND provider='legacy' FOR UPDATE",
        [orgId],
      );
      for (const row of legacy.rows) {
        const previous = decryptValue<ModelConfig>(this.key, orgId, "model", row.ciphertext);
        await client.query(
          `INSERT INTO strivon.model_connection(org_id,provider,model_id,base_url,ciphertext,tested_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(org_id,provider,model_id,base_url) DO NOTHING`,
          [
            orgId,
            previous.provider,
            previous.modelId,
            previous.baseUrl ?? "",
            row.ciphertext,
            row.tested_at,
          ],
        );
        await client.query("DELETE FROM strivon.model_connection WHERE org_id=$1 AND id=$2", [
          orgId,
          row.id,
        ]);
      }
      if (tested)
        await client.query(
          `INSERT INTO strivon.model_connection(org_id,provider,model_id,base_url,ciphertext)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(org_id,provider,model_id,base_url)
        DO UPDATE SET ciphertext=EXCLUDED.ciphertext,tested_at=clock_timestamp()`,
          [orgId, value.provider, value.modelId, value.baseUrl ?? "", ciphertext],
        );
      await audit(
        client,
        orgId,
        this.actor,
        activationId ? "Activated connection" : "Updated model",
        activationId ?? value.modelId,
      );
    });
  }
  async connections(orgId: string) {
    const rows = await this.pool.query<{
      id: string;
      ciphertext: string;
      tested_at: Date;
      cooldown_until: Date | null;
      consecutive_failures: number;
    }>(
      "SELECT id,ciphertext,tested_at,cooldown_until,consecutive_failures FROM strivon.model_connection WHERE org_id=$1 ORDER BY tested_at DESC",
      [orgId],
    );
    return rows.rows.map((row) => ({
      id: row.id,
      model: decryptValue<ModelConfig>(this.key, orgId, "model", row.ciphertext),
      testedAt: row.tested_at.toISOString(),
      cooldownUntil: row.cooldown_until?.toISOString() ?? null,
      consecutiveFailures: row.consecutive_failures,
    }));
  }
  async saveRepositoryApprovalMode(
    orgId: string,
    githubId: string,
    approvalMode: "forks" | "none" | "all",
  ): Promise<void> {
    if (!/^[0-9]{1,30}$/.test(githubId)) throw invalidRepositories();
    if (!["forks", "none", "all"].includes(approvalMode)) throw invalidConfiguration();
    await inTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE strivon.console_repository SET approval_mode=$3
       WHERE org_id=$1 AND github_id=$2`,
        [orgId, githubId, approvalMode],
      );
      if (result.rowCount !== 1) throw invalidRepositories();
      await audit(client, orgId, this.actor, "Changed approval mode", githubId);
    });
  }
  async saveFallbackConnections(
    orgId: string,
    input: { fallbackConnectionIds: string[]; contextFallbackConnectionId: string | null },
  ): Promise<void> {
    const uuid = /^[a-f0-9-]{36}$/i;
    if (
      !Array.isArray(input.fallbackConnectionIds) ||
      input.fallbackConnectionIds.length > 3 ||
      input.fallbackConnectionIds.some((id) => typeof id !== "string" || !uuid.test(id)) ||
      new Set(input.fallbackConnectionIds).size !== input.fallbackConnectionIds.length ||
      (input.contextFallbackConnectionId !== null &&
        (typeof input.contextFallbackConnectionId !== "string" ||
          !uuid.test(input.contextFallbackConnectionId)))
    ) {
      throw new AppError(
        "invalid_connection",
        "Choose up to 3 distinct saved connections for the fallback chain.",
      );
    }
    const ids = [...input.fallbackConnectionIds];
    if (input.contextFallbackConnectionId) ids.push(input.contextFallbackConnectionId);
    if (ids.length > 0) {
      const known = await this.pool.query<{ id: string }>(
        "SELECT id FROM strivon.model_connection WHERE org_id=$1 AND id=ANY($2::uuid[])",
        [orgId, ids],
      );
      if (known.rowCount !== new Set(ids).size) {
        throw new AppError(
          "invalid_connection",
          "Fallback connections must be saved connections from this instance.",
        );
      }
    }
    await inTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE strivon.app_configuration
       SET fallback_connection_ids=$2::uuid[],context_fallback_connection_id=$3,
           version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1`,
        [orgId, input.fallbackConnectionIds, input.contextFallbackConnectionId],
      );
      if (result.rowCount !== 1) throw invalidConfiguration();
      await audit(client, orgId, this.actor, "Changed fallback chain", "Organization");
    });
  }

  async saveUtilityConnection(orgId: string, id: string | null): Promise<void> {
    if (id !== null) {
      if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) {
        throw new AppError("invalid_connection", "Choose a saved utility connection.");
      }
      const known = await this.pool.query<{ id: string }>(
        "SELECT id FROM strivon.model_connection WHERE org_id=$1 AND id=$2",
        [orgId, id],
      );
      if (known.rowCount !== 1) {
        throw new AppError("invalid_connection", "Choose a saved connection from this instance.");
      }
    }
    await inTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE strivon.app_configuration
       SET utility_connection_id=$2,version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1`,
        [orgId, id],
      );
      if (result.rowCount !== 1) throw invalidConfiguration();
      await audit(client, orgId, this.actor, "Changed utility connection", id ?? "None");
    });
  }
  async recordConnectionFailure(orgId: string, model: ModelConfig): Promise<void> {
    await this.pool.query(
      `UPDATE strivon.model_connection
       SET consecutive_failures=consecutive_failures+1,
           cooldown_until=clock_timestamp()+make_interval(secs=>LEAST(300,15*power(2,LEAST(consecutive_failures,4))::int))
       WHERE org_id=$1 AND provider=$2 AND model_id=$3 AND base_url=$4`,
      [orgId, model.provider, model.modelId, model.baseUrl ?? ""],
    );
  }
  async recordConnectionSuccess(orgId: string, model: ModelConfig): Promise<void> {
    await this.pool.query(
      `UPDATE strivon.model_connection
       SET consecutive_failures=0,cooldown_until=NULL
       WHERE org_id=$1 AND provider=$2 AND model_id=$3 AND base_url=$4
         AND (consecutive_failures<>0 OR cooldown_until IS NOT NULL)`,
      [orgId, model.provider, model.modelId, model.baseUrl ?? ""],
    );
  }
  async activateConnection(orgId: string, id: string) {
    const connection = (await this.connections(orgId)).find((row) => row.id === id);
    if (!connection) throw invalidConfiguration();
    await this.saveModel(orgId, connection.model, true, id);
  }
  async removeConnection(orgId: string, id: string) {
    await inTransaction(this.pool, async (client) => {
      const config = await client.query<ConfigurationRow>(
        "SELECT * FROM strivon.app_configuration WHERE org_id=$1 FOR UPDATE",
        [orgId],
      );
      const rows = await client.query<{ ciphertext: string }>(
        "SELECT ciphertext FROM strivon.model_connection WHERE org_id=$1 AND id=$2",
        [orgId, id],
      );
      if (!rows.rows[0]) throw invalidConfiguration();
      const saved = decryptValue<ModelConfig>(this.key, orgId, "model", rows.rows[0].ciphertext);
      const current = config.rows[0]?.model_ciphertext
        ? decryptValue<ModelConfig>(this.key, orgId, "model", config.rows[0].model_ciphertext)
        : null;
      if (
        current &&
        current.provider === saved.provider &&
        current.modelId === saved.modelId &&
        (current.baseUrl ?? "") === (saved.baseUrl ?? "")
      )
        throw new AppError(
          "invalid_connection",
          "Choose another active connection before removing this one.",
        );
      await client.query("DELETE FROM strivon.model_connection WHERE org_id=$1 AND id=$2", [
        orgId,
        id,
      ]);
      await audit(client, orgId, this.actor, "Removed connection", id);
    });
  }
  async budget(orgId: string): Promise<{
    monthlyBudgetUsd: number | null;
    budgetPolicy: "hold" | "fallback";
  }> {
    const result = await this.pool.query<{
      monthly_budget_usd: string | null;
      budget_policy: "hold" | "fallback";
    }>("SELECT monthly_budget_usd,budget_policy FROM strivon.app_configuration WHERE org_id=$1", [
      orgId,
    ]);
    const row = result.rows[0];
    return {
      monthlyBudgetUsd:
        row?.monthly_budget_usd === null || row?.monthly_budget_usd === undefined
          ? null
          : Number(row.monthly_budget_usd),
      budgetPolicy: row?.budget_policy ?? "hold",
    };
  }
  async saveBudget(
    orgId: string,
    input: { monthlyBudgetUsd?: number | null; budgetPolicy?: "hold" | "fallback" },
  ): Promise<void> {
    validateBudget(input);
    await inTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE strivon.app_configuration
       SET monthly_budget_usd=$2,
           budget_policy=COALESCE($3,budget_policy),
           version=version+1,updated_at=clock_timestamp()
       WHERE org_id=$1`,
        [orgId, input.monthlyBudgetUsd ?? null, input.budgetPolicy ?? null],
      );
      if (result.rowCount !== 1) throw invalidConfiguration();
      await audit(client, orgId, this.actor, "Changed budget", "Organization");
    });
  }
  async saveRepositoryBudget(
    orgId: string,
    githubId: string,
    input: { monthlyBudgetUsd?: number | null; budgetPolicy?: "hold" | "fallback" },
  ): Promise<void> {
    validateBudget(input);
    if (!/^[0-9]{1,30}$/.test(githubId)) throw invalidRepositories();
    await inTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE strivon.console_repository
       SET monthly_budget_usd=$3,
           budget_policy=COALESCE($4,budget_policy)
       WHERE org_id=$1 AND github_id=$2`,
        [orgId, githubId, input.monthlyBudgetUsd ?? null, input.budgetPolicy ?? null],
      );
      if (result.rowCount !== 1) throw invalidRepositories();
      await audit(client, orgId, this.actor, "Changed repository budget", githubId);
    });
  }
  async repositories(orgId: string): Promise<Repository[]> {
    const result = await this.pool.query<RepositoryRow>(
      "SELECT * FROM strivon.console_repository WHERE org_id=$1 ORDER BY owner,name",
      [orgId],
    );
    return result.rows.map((row) => ({
      githubId: row.github_id,
      installationId: Number(row.installation_id),
      owner: row.owner,
      name: row.name,
      url: row.url,
      private: row.private,
      defaultBranch: row.default_branch,
      description: row.description,
      enabled: row.enabled,
      approvalMode:
        row.approval_mode === "none" || row.approval_mode === "all" ? row.approval_mode : "forks",
    }));
  }
  async syncRepositories(
    orgId: string,
    values: Repository[],
    expectedVersion?: number,
  ): Promise<void> {
    if (values.length > 2000 || new Set(values.map((r) => r.githubId)).size !== values.length)
      throw invalidRepositories();
    for (const value of values) validateRepository(value);
    await inTransaction(this.pool, async (client) => {
      const config = await client.query<{ org_id: string; version: string }>(
        "SELECT org_id,version FROM strivon.app_configuration WHERE org_id=$1 FOR UPDATE",
        [orgId],
      );
      if (config.rowCount !== 1) throw invalidConfiguration();
      if (
        expectedVersion !== undefined &&
        (!Number.isSafeInteger(expectedVersion) ||
          Number(config.rows[0]!.version) !== expectedVersion)
      ) {
        throw new AppError(
          "configuration_conflict",
          "configuration changed during GitHub synchronization; refresh and try again",
        );
      }
      await client.query(
        "DELETE FROM strivon.console_repository WHERE org_id=$1 AND NOT(github_id=ANY($2::text[]))",
        [orgId, values.map((r) => r.githubId)],
      );
      for (const r of values) {
        await client.query(
          `INSERT INTO strivon.console_repository(org_id,github_id,installation_id,owner,name,url,private,default_branch,description)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(org_id,github_id) DO UPDATE SET
          installation_id=EXCLUDED.installation_id,owner=EXCLUDED.owner,name=EXCLUDED.name,url=EXCLUDED.url,private=EXCLUDED.private,
          default_branch=EXCLUDED.default_branch,description=EXCLUDED.description,synced_at=clock_timestamp()`,
          [
            orgId,
            r.githubId,
            r.installationId,
            r.owner,
            r.name,
            r.url,
            r.private,
            r.defaultBranch,
            r.description,
          ],
        );
      }
      await client.query(
        "UPDATE strivon.app_configuration SET completed_at=CASE WHEN EXISTS(SELECT 1 FROM strivon.console_repository WHERE org_id=$1 AND enabled) THEN completed_at ELSE NULL END,version=version+1,updated_at=clock_timestamp() WHERE org_id=$1",
        [orgId],
      );
      await audit(client, orgId, this.actor, "Synced repositories", String(values.length));
    });
  }
  async selectRepositories(orgId: string, githubIds: string[]): Promise<void> {
    if (
      githubIds.length > 2000 ||
      githubIds.some((id) => typeof id !== "string" || !id || id.length > 100) ||
      new Set(githubIds).size !== githubIds.length
    )
      throw invalidRepositories();
    await inTransaction(this.pool, async (client) => {
      const config = await client.query<ConfigurationRow>(
        "SELECT * FROM strivon.app_configuration WHERE org_id=$1 FOR UPDATE",
        [orgId],
      );
      if (config.rowCount !== 1) throw invalidConfiguration();
      const known = await client.query<{ github_id: string; installation_id: string }>(
        "SELECT github_id,installation_id FROM strivon.console_repository WHERE org_id=$1 AND github_id=ANY($2::text[])",
        [orgId, githubIds],
      );
      if (known.rowCount !== githubIds.length) throw invalidRepositories();
      if (githubIds.length > 0) {
        const github = config.rows[0]!.github_ciphertext
          ? decryptValue<GithubConnection>(
              this.key,
              orgId,
              "github",
              config.rows[0]!.github_ciphertext!,
            )
          : null;
        if (
          !github ||
          known.rows.some((row) => Number(row.installation_id) !== github.installationId)
        )
          throw invalidRepositories();
      }
      await client.query(
        "UPDATE strivon.console_repository SET enabled=(github_id=ANY($2::text[])) WHERE org_id=$1",
        [orgId, githubIds],
      );
      await client.query(
        "UPDATE strivon.app_configuration SET completed_at=CASE WHEN EXISTS(SELECT 1 FROM strivon.console_repository WHERE org_id=$1 AND enabled) THEN completed_at ELSE NULL END,version=version+1,updated_at=clock_timestamp() WHERE org_id=$1",
        [orgId],
      );
      await audit(
        client,
        orgId,
        this.actor,
        "Selected repositories",
        githubIds.join(", ") || "None",
      );
    });
  }
  async completeSetup(orgId: string): Promise<void> {
    await inTransaction(this.pool, async (client) => {
      const config = await client.query<ConfigurationRow>(
        "SELECT * FROM strivon.app_configuration WHERE org_id=$1 FOR UPDATE",
        [orgId],
      );
      const row = config.rows[0];
      const github = row?.github_ciphertext
        ? decryptValue<GithubConnection>(this.key, orgId, "github", row.github_ciphertext)
        : null;
      const repositories = await client.query(
        "SELECT 1 FROM strivon.console_repository WHERE org_id=$1 AND enabled AND installation_id=$2 LIMIT 1",
        [orgId, github?.installationId ?? 0],
      );
      if (
        !row ||
        !row.github_ciphertext ||
        !row.model_ciphertext ||
        !row.github_tested_at ||
        !row.model_tested_at ||
        !repositories.rowCount
      )
        throw new AppError(
          "setup_incomplete",
          "test GitHub and a model connection, then enable at least one repository",
        );
      await client.query(
        "UPDATE strivon.app_configuration SET completed_at=COALESCE(completed_at,clock_timestamp()),version=version+1,updated_at=clock_timestamp() WHERE org_id=$1",
        [orgId],
      );
      await audit(client, orgId, this.actor, "Completed setup", "Instance");
    });
  }
}
function invalidConfiguration(): AppError {
  return new AppError("invalid_configuration", "invalid instance configuration");
}
function invalidRepositories(): AppError {
  return new AppError(
    "invalid_repositories",
    "select repositories from this instance's connected GitHub App",
  );
}
function validateRepository(r: Repository): void {
  let url: URL;
  try {
    url = new URL(r.url);
  } catch {
    throw invalidRepositories();
  }
  if (
    !/^[0-9]+$/.test(r.githubId) ||
    !Number.isSafeInteger(r.installationId) ||
    r.installationId < 1 ||
    !/^[a-zA-Z0-9_.-]+$/.test(r.owner) ||
    !/^[a-zA-Z0-9_.-]+$/.test(r.name) ||
    [".", ".."].includes(r.owner) ||
    [".", ".."].includes(r.name) ||
    url.origin !== "https://github.com" ||
    url.username ||
    url.password ||
    typeof r.private !== "boolean" ||
    !r.defaultBranch ||
    r.defaultBranch.length > 500 ||
    (r.description !== null && (typeof r.description !== "string" || r.description.length > 10_000))
  )
    throw invalidRepositories();
}

function validateBudget(input: {
  monthlyBudgetUsd?: number | null;
  budgetPolicy?: "hold" | "fallback";
}): void {
  if (
    input.monthlyBudgetUsd !== undefined &&
    input.monthlyBudgetUsd !== null &&
    (typeof input.monthlyBudgetUsd !== "number" ||
      !Number.isFinite(input.monthlyBudgetUsd) ||
      input.monthlyBudgetUsd < 0 ||
      input.monthlyBudgetUsd > 1_000_000_000)
  ) {
    throw invalidConfiguration();
  }
  if (
    input.budgetPolicy !== undefined &&
    input.budgetPolicy !== "hold" &&
    input.budgetPolicy !== "fallback"
  ) {
    throw invalidConfiguration();
  }
}
