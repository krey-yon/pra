import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { exchangeInstallationToken, type TokenRequest } from "./installation-token.ts";

const installationTokenUrl = "https://api.github.com/app/installations/7/access_tokens";
const expiresAt = "2026-01-01T00:00:00Z";

test("exchange returns the installation token for installation 7", async () => {
  const request: TokenRequest = (url, init) => {
    expect(url).toBe(installationTokenUrl);
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer test-jwt");
    expect(init.headers.accept).toBe("application/vnd.github+json");
    return Promise.resolve({
      status: 201,
      body: { token: "ghs_local", expires_at: expiresAt },
    });
  };
  const result = await exchangeInstallationToken("test-jwt", 7, request);
  expect(result.token).toBe("ghs_local");
  expect(result.expiresAt).toBe(expiresAt);
});

test("status 401 throws github token exchange failed", async () => {
  const error = await errorFromExchange(unauthorizedRequest());
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "github_token_exchange",
    message: "github token exchange failed",
  });
});

function unauthorizedRequest(): TokenRequest {
  return () => Promise.resolve({ status: 401, body: { message: "Bad credentials" } });
}

async function errorFromExchange(request: TokenRequest): Promise<unknown> {
  try {
    await exchangeInstallationToken("test-jwt", 7, request);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
