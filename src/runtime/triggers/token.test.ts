import { expect, test } from "vitest";
import {
  buildTriggerActionUrl,
  signConfirmProof,
  signTriggerToken,
  verifyConfirmProof,
  verifyTriggerToken,
} from "./token.ts";

const secret = "test-trigger-secret-key";

test("signTriggerToken and verifyTriggerToken validate HMAC, expiry, and repo fields", () => {
  const now = 1_700_000_000_000;
  const token = signTriggerToken(
    {
      installationId: 42,
      owner: "krey-yon",
      repository: "Aira_Cloud",
      prNumber: 30,
      headSha: "2d2d0e55469942a17a62848676a6809eefd8fcfd",
      action: "diagram",
      ttlSeconds: 300,
      nowMs: now,
    },
    secret,
  );

  const verified = verifyTriggerToken(token, secret, now + 60_000);
  expect(verified).toMatchObject({
    installationId: 42,
    owner: "krey-yon",
    repository: "Aira_Cloud",
    prNumber: 30,
    action: "diagram",
  });

  expect(verifyTriggerToken(token, "wrong-secret", now + 60_000)).toBeNull();
  expect(verifyTriggerToken(token, secret, now + 305_000)).toBeNull();
  expect(verifyTriggerToken(`${token}x`, secret, now)).toBeNull();
});

test("confirm proof binds GET confirmation page to POST submission", () => {
  const now = 1_700_000_000_000;
  const url = buildTriggerActionUrl(
    "https://strivon.example.com",
    {
      installationId: 1,
      owner: "acme",
      repository: "app",
      prNumber: 5,
      headSha: "abcdef1",
      action: "review",
    },
    secret,
  );
  const token = new URL(url).searchParams.get("token")!;
  const proof = signConfirmProof(token, secret, now);
  expect(verifyConfirmProof(token, proof, secret, now + 10_000)).toBe(true);
  expect(verifyConfirmProof(token, proof, secret, now + 1_000_000)).toBe(false);
  expect(verifyConfirmProof(`${token}tamper`, proof, secret, now)).toBe(false);
});
