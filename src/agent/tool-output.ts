import { AppError } from "../errors/app-error.ts";

export function capToolOutput(text: string, maxBytes: number): string {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new AppError("invalid_output_cap", "invalid output cap");
  }
  const bytes = Buffer.from(text);
  if (bytes.byteLength <= maxBytes) {
    return text;
  }
  return bytes.subarray(0, maxBytes).toString("utf8");
}
