import { AppError } from "../../errors/app-error.ts";

const signaturePrefix = "sha256=";
const hexDigest = /^[0-9a-fA-F]{64}$/;

export function rejectMissingOrShortSignature(signatureHeader: string | undefined): void {
  if (!isSha256HexHeader(signatureHeader)) {
    throw new AppError("invalid_webhook_signature", "invalid webhook signature");
  }
}

function isSha256HexHeader(signatureHeader: string | undefined): signatureHeader is string {
  if (signatureHeader === undefined || signatureHeader.length === 0) {
    return false;
  }
  if (!signatureHeader.startsWith(signaturePrefix)) {
    return false;
  }
  return hexDigest.test(signatureHeader.slice(signaturePrefix.length));
}
