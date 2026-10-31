import { createHmac, timingSafeEqual } from "node:crypto";

const signaturePrefix = "sha256=";

export function webhookSignatureMatches(
  rawBody: Buffer,
  signatureHeader: string,
  secret: string,
): boolean {
  if (!signatureHeader.startsWith(signaturePrefix)) {
    return false;
  }
  const provided = decodeHex(signatureHeader.slice(signaturePrefix.length));
  if (provided === undefined) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  if (provided.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(provided, expected);
}

function decodeHex(hex: string): Buffer | undefined {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return undefined;
  }
  return Buffer.from(hex, "hex");
}
