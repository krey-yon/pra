import { audit } from "./audit.ts";
import { randomBytes, scrypt, timingSafeEqual, createHmac } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AppError } from "../errors/app-error.ts";
import { inTransaction } from "../db/transaction.ts";
import { rootKey, tokenHash, equalTokens, csrfFor } from "./crypto.ts";
import type { ConsoleSession, LoginResult, ConsoleUser } from "./types.ts";

const parameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_TTL_SECONDS = 12 * 3600;
export const REMEMBER_SESSION_TTL_SECONDS = 30 * 24 * 3600;
const SLIDING_REFRESH_AFTER_SECONDS = 24 * 3600;
let activeHashes = 0;
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (activeHashes >= 8)
    throw new AppError("rate_limited", "too many authentication attempts; try again later");
  activeHashes++;
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(password, salt, 64, parameters, (error, key) =>
        error ? reject(error) : resolve(key),
      ),
    );
  } finally {
    activeHashes--;
  }
}
function emailValue(value: string): string {
  if (typeof value !== "string")
    throw new AppError(
      "invalid_account",
      "enter a valid email and a password of at least 12 characters",
    );
  const email = value.trim().toLowerCase();
  if (
    email.length > 254 ||
    [...email].some((c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) === 127) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  )
    throw invalidAccount();
  return email;
}
function invalidAccount(): AppError {
  return new AppError(
    "invalid_account",
    "enter a valid email and a password of at least 12 characters",
  );
}
function validPassword(value: string): boolean {
  return typeof value === "string" && value.length >= 12 && Buffer.byteLength(value) <= 1024;
}
async function passwordHash(password: string): Promise<string> {
  const salt = randomBytes(16),
    key = await derive(password, salt);
  return `scrypt:32768:8:1:${salt.toString("hex")}:${key.toString("hex")}`;
}
async function passwordMatches(password: string, hash: string): Promise<boolean> {
  const parts = hash.split(":");
  if (
    parts.length !== 6 ||
    parts.slice(0, 4).join(":") !== "scrypt:32768:8:1" ||
    !/^[a-f0-9]{32}$/.test(parts[4]!) ||
    !/^[a-f0-9]{128}$/.test(parts[5]!)
  )
    throw new AppError("authentication_unavailable", "authentication is unavailable");
  const candidate = await derive(password, Buffer.from(parts[4]!, "hex"));
  return timingSafeEqual(candidate, Buffer.from(parts[5]!, "hex"));
}
const dummyHash = `scrypt:32768:8:1:${"0".repeat(32)}:${"0".repeat(128)}`;

export class AuthService {
  private readonly pool: Pool;
  private readonly key: Buffer;
  private readonly bootstrapToken: string;
  constructor(pool: Pool, options: { bootstrapToken: string; encryptionKey: string }) {
    this.pool = pool;
    this.key = rootKey(options.encryptionKey);
    if (!/^[a-f0-9]{64}$/i.test(options.bootstrapToken))
      throw new AppError("invalid_bootstrap_token", "invalid bootstrap configuration");
    this.bootstrapToken = options.bootstrapToken;
  }
  async hasOwner(): Promise<boolean> {
    return (await this.pool.query("SELECT 1 FROM strivon.console_user LIMIT 1")).rowCount !== 0;
  }
  private async rate(scope: string, ip: string): Promise<void> {
    const key = createHmac("sha256", this.key)
      .update(`${scope}:${ip.slice(0, 200)}`)
      .digest("hex");
    const result = await this.pool.query<{ attempts: number }>(
      `INSERT INTO strivon.auth_rate_limit(key_hash,attempts) VALUES($1,1)
      ON CONFLICT(key_hash) DO UPDATE SET attempts=CASE WHEN auth_rate_limit.window_started_at<clock_timestamp()-interval '10 minutes' THEN 1 ELSE auth_rate_limit.attempts+1 END,
      window_started_at=CASE WHEN auth_rate_limit.window_started_at<clock_timestamp()-interval '10 minutes' THEN clock_timestamp() ELSE auth_rate_limit.window_started_at END RETURNING attempts`,
      [key],
    );
    if (result.rows[0]!.attempts > 10)
      throw new AppError("rate_limited", "too many authentication attempts; try again later");
    // Bounded retention; identifiers are HMACs, never raw addresses.
    await this.pool.query(
      "DELETE FROM strivon.auth_rate_limit WHERE window_started_at<clock_timestamp()-interval '1 day'",
    );
  }
  async claimBootstrap(token: string, ip = "unknown"): Promise<string> {
    await this.rate("bootstrap", ip);
    if (await this.hasOwner())
      throw new AppError("registration_closed", "an owner already exists; sign in");
    if (typeof token !== "string" || !equalTokens(token, this.bootstrapToken))
      throw new AppError("invalid_bootstrap", "open the setup link printed by the installer");
    const claim = randomBytes(32).toString("hex");
    await this.pool.query(
      "DELETE FROM strivon.bootstrap_claim WHERE expires_at<=clock_timestamp()",
    );
    await this.pool.query(
      "INSERT INTO strivon.bootstrap_claim(token_hash,expires_at) VALUES($1,clock_timestamp()+interval '10 minutes')",
      [tokenHash(claim)],
    );
    return claim;
  }
  async validBootstrapClaim(claim: string): Promise<boolean> {
    if (!/^[a-f0-9]{64}$/.test(claim) || (await this.hasOwner())) return false;
    return (
      (
        await this.pool.query(
          "SELECT 1 FROM strivon.bootstrap_claim WHERE token_hash=$1 AND expires_at>clock_timestamp()",
          [tokenHash(claim)],
        )
      ).rowCount === 1
    );
  }
  async register(input: {
    email: string;
    password: string;
    claim: string;
    remember?: boolean;
    ip?: string;
  }): Promise<LoginResult> {
    await this.rate("register", input.ip ?? "unknown");
    const email = emailValue(input.email);
    if (!validPassword(input.password)) throw invalidAccount();
    if (!/^[a-f0-9]{64}$/.test(input.claim))
      throw new AppError("invalid_bootstrap", "open the setup link printed by the installer");
    // No database lock is held during the password KDF.
    const hash = await passwordHash(input.password);
    return inTransaction(this.pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(736498237402::bigint)");
      if ((await client.query("SELECT 1 FROM strivon.console_user LIMIT 1")).rowCount)
        throw new AppError("registration_closed", "an owner already exists; sign in");
      const claim = await client.query(
        "DELETE FROM strivon.bootstrap_claim WHERE token_hash=$1 AND expires_at>clock_timestamp() RETURNING token_hash",
        [tokenHash(input.claim)],
      );
      if (claim.rowCount !== 1)
        throw new AppError(
          "invalid_bootstrap",
          "setup authorization expired; open the installer's setup link again",
        );
      const org = await client.query<{ id: string }>(
        "INSERT INTO strivon.organization DEFAULT VALUES RETURNING id",
      );
      const orgId = org.rows[0]!.id;
      const user = await client.query<{ id: string }>(
        "INSERT INTO strivon.console_user(org_id,email,password_hash) VALUES($1,$2,$3) RETURNING id",
        [orgId, email, hash],
      );
      await client.query("INSERT INTO strivon.app_configuration(org_id) VALUES($1)", [orgId]);
      await client.query("DELETE FROM strivon.bootstrap_claim");
      await audit(client, orgId, email, "Owner registered", email);
      return this.session(
        client,
        { id: user.rows[0]!.id, orgId, email, role: "owner" },
        input.remember ?? true,
      );
    });
  }
  async invite(actor: ConsoleUser, address: string, role: string) {
    if (actor.role !== "owner" && actor.role !== "admin")
      throw new AppError("forbidden", "Administrator required");
    if (role !== "admin" && role !== "member")
      throw new AppError("invalid_role", "Choose admin or member.");
    const email = emailValue(address);
    const token = randomBytes(32).toString("hex");
    return inTransaction(this.pool, async (client) => {
      const result = await client.query<{ expires_at: Date }>(
        `
        INSERT INTO strivon.user_invite(org_id,email,role,token_hash)
        SELECT $1,$2,$3,$4 WHERE NOT EXISTS(SELECT FROM strivon.console_user WHERE email=$2)
        ON CONFLICT(email) DO UPDATE SET token_hash=excluded.token_hash,role=excluded.role,expires_at=excluded.expires_at
        WHERE user_invite.org_id=excluded.org_id RETURNING expires_at`,
        [actor.orgId, email, role, tokenHash(token)],
      );
      if (!result.rowCount) throw new AppError("already_registered", "Already registered");
      await audit(client, actor.orgId, actor.email, `Invited ${role}`, email);
      return { token, expiresAt: result.rows[0]!.expires_at.toISOString() };
    });
  }
  async acceptInvite(token: string, password: string, remember: boolean, ip: string) {
    await this.rate("invite", ip);
    const invalid = new AppError("invalid_invite", "Invitation expired or invalid");
    if (!/^[a-f0-9]{64}$/.test(token)) throw invalid;
    if (!validPassword(password)) throw invalidAccount();
    const hash = await passwordHash(password);
    return inTransaction(this.pool, async (client) => {
      const result = await client.query<ConsoleUser>(
        `
        WITH invite AS (
          DELETE FROM strivon.user_invite WHERE token_hash=$1 AND expires_at>clock_timestamp()
          RETURNING org_id,email,role
        )
        INSERT INTO strivon.console_user(org_id,email,role,password_hash)
        SELECT org_id,email,role,$2 FROM invite ON CONFLICT(email) DO NOTHING
        RETURNING id,org_id AS "orgId",email,role`,
        [tokenHash(token), hash],
      );
      const user = result.rows[0];
      if (!user) throw invalid;
      await audit(client, user.orgId, user.email, "Accepted invitation", user.role);
      return this.session(client, user, remember);
    });
  }
  async login(input: {
    email: string;
    password: string;
    remember?: boolean;
    ip?: string;
  }): Promise<LoginResult> {
    await this.rate("login", input.ip ?? "unknown");
    const email =
      typeof input.email === "string" ? input.email.trim().toLowerCase().slice(0, 254) : "";
    const password =
      typeof input.password === "string" && Buffer.byteLength(input.password) <= 1024
        ? input.password
        : "";
    const result = await this.pool.query<{
      id: string;
      org_id: string;
      email: string;
      role: ConsoleUser["role"];
      password_hash: string;
    }>("SELECT id,org_id,email,role,password_hash FROM strivon.console_user WHERE email=$1", [
      email,
    ]);
    const row = result.rows[0];
    const matches = await passwordMatches(password, row?.password_hash ?? dummyHash);
    if (!row || !matches) throw new AppError("invalid_login", "email or password is incorrect");
    return inTransaction(this.pool, (client) =>
      this.session(
        client,
        { id: row.id, orgId: row.org_id, email: row.email, role: row.role },
        input.remember ?? true,
      ),
    );
  }
  private async session(
    client: PoolClient,
    user: ConsoleUser,
    remember = true,
  ): Promise<LoginResult> {
    const sessionToken = randomBytes(32).toString("hex");
    const sessionMaxAge = remember ? REMEMBER_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS;
    await client.query("DELETE FROM strivon.console_session WHERE expires_at<=clock_timestamp()");
    await client.query(
      "INSERT INTO strivon.console_session(token_hash,user_id,expires_at) VALUES($1,$2,clock_timestamp()+make_interval(secs=>$3))",
      [tokenHash(sessionToken), user.id, sessionMaxAge],
    );
    return {
      user,
      sessionToken,
      csrfToken: csrfFor(this.key, sessionToken),
      sessionMaxAge,
    };
  }
  async authenticate(sessionToken: string): Promise<ConsoleSession | null> {
    if (!/^[a-f0-9]{64}$/.test(sessionToken)) return null;
    const result = await this.pool.query<{
      id: string;
      org_id: string;
      email: string;
      role: ConsoleUser["role"];
    }>(
      `SELECT u.id,u.org_id,u.email,u.role FROM strivon.console_session s JOIN strivon.console_user u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp()`,
      [tokenHash(sessionToken)],
    );
    const row = result.rows[0];
    return row
      ? {
          user: { id: row.id, orgId: row.org_id, email: row.email, role: row.role },
          csrfToken: csrfFor(this.key, sessionToken),
        }
      : null;
  }
  /** Extends persistent ("remember me") sessions on a sliding 30-day window without extra DB writes on every request. */
  async refreshPersistentSession(sessionToken: string): Promise<number | null> {
    if (!/^[a-f0-9]{64}$/.test(sessionToken)) return null;
    const result = await this.pool.query(
      `UPDATE strivon.console_session
       SET expires_at = clock_timestamp() + make_interval(secs => $2)
       WHERE token_hash = $1
         AND expires_at > clock_timestamp()
         AND expires_at - created_at > interval '1 day'
         AND expires_at < clock_timestamp() + make_interval(secs => $3)`,
      [
        tokenHash(sessionToken),
        REMEMBER_SESSION_TTL_SECONDS,
        REMEMBER_SESSION_TTL_SECONDS - SLIDING_REFRESH_AFTER_SECONDS,
      ],
    );
    return result.rowCount === 1 ? REMEMBER_SESSION_TTL_SECONDS : null;
  }
  async logout(token: string): Promise<void> {
    if (/^[a-f0-9]{64}$/.test(token))
      await this.pool.query("DELETE FROM strivon.console_session WHERE token_hash=$1", [
        tokenHash(token),
      ]);
  }
  async changePassword(input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
    ip?: string;
  }): Promise<void> {
    await this.rate("password", input.ip ?? "unknown");
    if (!validPassword(input.newPassword)) throw invalidAccount();
    const current =
      typeof input.currentPassword === "string" && Buffer.byteLength(input.currentPassword) <= 1024
        ? input.currentPassword
        : "";
    const result = await this.pool.query<{ org_id: string; email: string; password_hash: string }>(
      "SELECT org_id,email,password_hash FROM strivon.console_user WHERE id=$1",
      [input.userId],
    );
    const row = result.rows[0];
    const matches = await passwordMatches(current, row?.password_hash ?? dummyHash);
    if (!row || !matches)
      throw new AppError("invalid_credentials", "current password is incorrect");
    const hash = await passwordHash(input.newPassword);
    await inTransaction(this.pool, async (client) => {
      await client.query("UPDATE strivon.console_user SET password_hash=$1 WHERE id=$2", [
        hash,
        input.userId,
      ]);
      await audit(client, row.org_id, row.email, "Changed password", row.email);
    });
  }
  async resetPassword(input: {
    email: string;
    bootstrapToken: string;
    newPassword: string;
    ip?: string;
  }): Promise<void> {
    await this.rate("reset", input.ip ?? "unknown");
    if (
      typeof input.bootstrapToken !== "string" ||
      !equalTokens(input.bootstrapToken, this.bootstrapToken)
    ) {
      throw new AppError("invalid_bootstrap", "enter a valid bootstrap token");
    }
    const email = emailValue(input.email);
    if (!validPassword(input.newPassword)) throw invalidAccount();
    const hash = await passwordHash(input.newPassword);
    await inTransaction(this.pool, async (client) => {
      const updated = await client.query<{ id: string; org_id: string }>(
        "UPDATE strivon.console_user SET password_hash=$1 WHERE email=$2 AND role='owner' RETURNING id,org_id",
        [hash, email],
      );
      if (updated.rowCount !== 1) {
        throw new AppError("invalid_reset", "no owner account matches that email");
      }
      await audit(client, updated.rows[0]!.org_id, "Bootstrap", "Reset password", email);
      await client.query("DELETE FROM strivon.console_session WHERE user_id=$1", [
        updated.rows[0]!.id,
      ]);
    });
  }
}
