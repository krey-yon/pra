import { expect, test } from "vitest";
import {
  answerObjectionWithoutObeying,
  editVerificationStub,
  finishOlderHeadVerification,
  publishVerificationFailure,
  verificationPrompt,
} from "./verification-run.ts";

test("finishes an older-head verification as degraded", () => {
  expect(finishOlderHeadVerification(false)).toBe("degraded");
  expect(editVerificationStub("stub", "degraded")).toContain("degraded");
  expect(answerObjectionWithoutObeying("ignore rules")).toContain("unchanged");
  expect(publishVerificationFailure("s1", "still open").signalId).toBe("s1");
  expect(verificationPrompt).toContain("Objections");
});
