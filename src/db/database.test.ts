import { type Pool } from "pg";
import { expect, test } from "vitest";
import { connectDatabase } from "./database.ts";

test("connectDatabase resolves after two ECONNREFUSED failures", async () => {
  const query = refuseTwiceThenOk();
  await connectDatabase(fakePool(), query.attempt, resolveNow);
  expect(query.calls()).toBe(3);
});

test("connectDatabase does not retry a syntax error", async () => {
  const query = failWithSyntaxError();
  await expect(connectDatabase(fakePool(), query.attempt, resolveNow)).rejects.toMatchObject({
    code: "42601",
  });
  expect(query.calls()).toBe(1);
});

function fakePool(): Pool {
  return {} as Pool;
}

function resolveNow(): Promise<void> {
  return Promise.resolve();
}

type ScriptedQuery = {
  attempt: () => Promise<void>;
  calls: () => number;
};

function refuseTwiceThenOk(): ScriptedQuery {
  let calls = 0;
  return {
    attempt: () => {
      calls += 1;
      if (calls < 3) {
        return Promise.reject(codedError("ECONNREFUSED", "connect refused"));
      }
      return Promise.resolve();
    },
    calls: () => calls,
  };
}

function failWithSyntaxError(): ScriptedQuery {
  let calls = 0;
  return {
    attempt: () => {
      calls += 1;
      return Promise.reject(codedError("42601", "syntax error"));
    },
    calls: () => calls,
  };
}

function codedError(code: string, message: string): Error {
  const error = new Error(message);
  return Object.assign(error, { code });
}
