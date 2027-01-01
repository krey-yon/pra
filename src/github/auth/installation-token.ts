import { AppError } from "../../errors/app-error.ts";
import { resolveGithubApiOrigin } from "../api-origin.ts";

export type TokenRequest = (
  url: string,
  init: { method: "POST"; headers: { authorization: string; accept: string } },
) => Promise<{ status: number; body: unknown }>;

export type InstallationToken = { token: string; expiresAt: string };

export async function exchangeInstallationToken(
  jwt: string,
  installationId: number,
  request: TokenRequest,
  env: NodeJS.ProcessEnv = process.env,
): Promise<InstallationToken> {
  const response = await request(installationAccessTokensUrl(installationId, env), {
    method: "POST",
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: "application/vnd.github+json",
    },
  });
  if (response.status !== 201) {
    throw tokenExchangeFailed();
  }
  return readInstallationToken(response.body);
}

function installationAccessTokensUrl(installationId: number, env: NodeJS.ProcessEnv): string {
  return `${resolveGithubApiOrigin(env)}/app/installations/${installationId}/access_tokens`;
}

function readInstallationToken(body: unknown): InstallationToken {
  if (!isRecord(body)) {
    throw tokenExchangeFailed();
  }
  const token = body.token;
  const expiresAt = body.expires_at;
  if (!isNonEmptyString(token) || !isNonEmptyString(expiresAt)) {
    throw tokenExchangeFailed();
  }
  return { token, expiresAt };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function tokenExchangeFailed(): AppError {
  return new AppError("github_token_exchange", "github token exchange failed");
}
