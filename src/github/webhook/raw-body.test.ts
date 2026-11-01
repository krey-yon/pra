import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { keepRawBody, rawBodyOf, readRawBody } from "./raw-body.ts";

test("two chunks become one buffer with their bytes in order", async () => {
  const body = await readRawBody(byteChunks(Uint8Array.of(1, 2), Uint8Array.of(3, 4)));
  expect(body).toEqual(Buffer.from([1, 2, 3, 4]));
});

test("a stream whose bytes exceed maxBytes throws payload too large", async () => {
  const error = await errorFromRead(byteChunks(Uint8Array.of(1, 2), Uint8Array.of(3)), 2);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "payload_too_large",
    message: "payload too large",
  });
});

test("keepRawBody then rawBodyOf returns the same buffer", () => {
  const request = {};
  const body = Buffer.from("raw");
  keepRawBody(request, body);
  expect(rawBodyOf(request)).toBe(body);
});

test("rawBodyOf on a fresh object throws missing raw body", () => {
  const error = errorFromRawBody({});
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "missing_raw_body",
    message: "missing raw body",
  });
});

async function* byteChunks(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) {
    yield part;
  }
}

async function errorFromRead(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number,
): Promise<unknown> {
  try {
    await readRawBody(chunks, maxBytes);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function errorFromRawBody(request: object): unknown {
  try {
    rawBodyOf(request);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
