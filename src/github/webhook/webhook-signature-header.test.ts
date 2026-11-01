import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { rejectMissingOrShortSignature } from "./webhook-signature-header.ts";

test("undefined signature header throws invalid webhook signature", () => {
  expectInvalidSignature(undefined);
});

test("empty signature header throws invalid webhook signature", () => {
  expectInvalidSignature("");
});

test("sha256=abc throws invalid webhook signature", () => {
  expectInvalidSignature("sha256=abc");
});

test("sha256= plus 64 hex characters returns", () => {
  expect(() => {
    rejectMissingOrShortSignature(`sha256=${"f".repeat(64)}`);
  }).not.toThrow();
});

function expectInvalidSignature(signatureHeader: string | undefined): void {
  const error = errorFromReject(signatureHeader);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_webhook_signature",
    message: "invalid webhook signature",
  });
}

function errorFromReject(signatureHeader: string | undefined): unknown {
  try {
    rejectMissingOrShortSignature(signatureHeader);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
