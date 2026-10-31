import { expect, test } from "vitest";
import { fillMissingLocalAppKey } from "./local-app-key.ts";

test("empty env receives a pem, id 1, and the local webhook secret", () => {
  const env: NodeJS.ProcessEnv = {};
  fillMissingLocalAppKey(env);
  expect(env.GITHUB_APP_PRIVATE_KEY?.includes("BEGIN")).toBe(true);
  expect(env.GITHUB_APP_ID).toBe("1");
  expect(env.WEBHOOK_SECRET).toBe("pra-local-webhook");
});

test("existing pem, id, and secret stay unchanged", () => {
  const env: NodeJS.ProcessEnv = {
    GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nkeep\n-----END RSA PRIVATE KEY-----",
    GITHUB_APP_ID: "42",
    WEBHOOK_SECRET: "already-set",
  };
  const privateKey = env.GITHUB_APP_PRIVATE_KEY;
  const appId = env.GITHUB_APP_ID;
  const webhookSecret = env.WEBHOOK_SECRET;
  fillMissingLocalAppKey(env);
  expect(env.GITHUB_APP_PRIVATE_KEY).toBe(privateKey);
  expect(env.GITHUB_APP_ID).toBe(appId);
  expect(env.WEBHOOK_SECRET).toBe(webhookSecret);
});
