import { AppError } from "../../errors/app-error.ts";

export const webhookMaxBodyBytes = 1_048_576;

export async function readRawBody(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number = webhookMaxBodyBytes,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    const next = total + chunk.byteLength;
    if (next > maxBytes) {
      throw new AppError("payload_too_large", "payload too large");
    }
    parts.push(Buffer.from(chunk));
    total = next;
  }
  return Buffer.concat(parts);
}

const rawBodies = new WeakMap<object, Buffer>();

export function keepRawBody(request: object, body: Buffer): void {
  rawBodies.set(request, body);
}

export function rawBodyOf(request: object): Buffer {
  const body = rawBodies.get(request);
  if (body === undefined) {
    throw new AppError("missing_raw_body", "missing raw body");
  }
  return body;
}
