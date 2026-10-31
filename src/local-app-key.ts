import { generateKeyPairSync } from "node:crypto";

export function fillMissingLocalAppKey(env: NodeJS.ProcessEnv): void {
  fillPrivateKey(env);
  fillAppId(env);
  fillWebhookSecret(env);
}

function fillPrivateKey(env: NodeJS.ProcessEnv): void {
  if (hasPrivateKeyPem(env.GITHUB_APP_PRIVATE_KEY)) {
    return;
  }
  env.GITHUB_APP_PRIVATE_KEY = createPkcs1PrivateKey();
}

function hasPrivateKeyPem(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  return value.includes("BEGIN") && value.includes("PRIVATE KEY");
}

function createPkcs1PrivateKey(): string {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: {
      type: "pkcs1",
      format: "pem",
    },
  });
  return privateKey;
}

function fillAppId(env: NodeJS.ProcessEnv): void {
  if (isPresent(env.GITHUB_APP_ID)) {
    return;
  }
  env.GITHUB_APP_ID = "1";
}

function fillWebhookSecret(env: NodeJS.ProcessEnv): void {
  if (isPresent(env.WEBHOOK_SECRET)) {
    return;
  }
  env.WEBHOOK_SECRET = "pra-local-webhook";
}

function isPresent(value: string | undefined): boolean {
  return value !== undefined && value.length > 0;
}
