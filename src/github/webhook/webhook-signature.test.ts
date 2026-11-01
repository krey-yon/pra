import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { webhookSignatureMatches } from "./webhook-signature.ts";

const secret = "top-secret";
const body = Buffer.from('{"hook":"ping"}');

test("sha256= plus the hmac hex matches the raw body", () => {
  const header = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  expect(webhookSignatureMatches(body, header, secret)).toBe(true);
});

test("one changed body byte rejects the same header", () => {
  const header = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const changed = Buffer.from(body);
  changed[0] ^= 0xff;
  expect(webhookSignatureMatches(changed, header, secret)).toBe(false);
});

test("a different secret rejects a correct body", () => {
  const header = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  expect(webhookSignatureMatches(body, header, "other-secret")).toBe(false);
});

test("a header without the sha256= prefix is rejected", () => {
  const header = createHmac("sha256", secret).update(body).digest("hex");
  expect(webhookSignatureMatches(body, header, secret)).toBe(false);
});

test("a tampered body fails the signature check", () => {
  const original = Buffer.from("original body");
  const header = `sha256=${createHmac("sha256", "s").update(original).digest("hex")}`;
  expect(webhookSignatureMatches(Buffer.from("original body!"), header, "s")).toBe(false);
  expect(webhookSignatureMatches(original, header, "s")).toBe(true);
});
