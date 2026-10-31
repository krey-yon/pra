import { expect, test } from "vitest";
import { isIdempotentRead, retryIdempotentRead } from "./github-retry.ts";

test("POST that rejects is called once and the promise rejects", async () => {
  let calls = 0;
  const read = (): Promise<string> => {
    calls += 1;
    return Promise.reject(new Error("nope"));
  };
  await expect(retryIdempotentRead("POST", read)).rejects.toThrow("nope");
  expect(calls).toBe(1);
});

test("GET that rejects twice and then resolves is called 3 times and resolves", async () => {
  let calls = 0;
  const read = (): Promise<string> => {
    calls += 1;
    if (calls < 3) {
      return Promise.reject(new Error("retry"));
    }
    return Promise.resolve("ok");
  };
  await expect(retryIdempotentRead("GET", read)).resolves.toBe("ok");
  expect(calls).toBe(3);
});

test("get, HEAD, and options are idempotent; post and patch are not", () => {
  expect(isIdempotentRead("get")).toBe(true);
  expect(isIdempotentRead("HEAD")).toBe(true);
  expect(isIdempotentRead("options")).toBe(true);
  expect(isIdempotentRead("post")).toBe(false);
  expect(isIdempotentRead("patch")).toBe(false);
});
