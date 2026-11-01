import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { paginateList } from "./github-pages.ts";

test("pages of 2, 2, then 1 item with perPage 2 return five items", async () => {
  const pages = [[1, 2], [3, 4], [5]];
  const calls: number[] = [];
  const items = await paginateList(async (page) => {
    calls.push(page);
    return pages[page - 1] ?? [];
  }, 2);
  expect(items).toEqual([1, 2, 3, 4, 5]);
  expect(calls).toEqual([1, 2, 3]);
});

test("an empty first page returns an empty list and is called once", async () => {
  const calls: number[] = [];
  const items = await paginateList(async (page) => {
    calls.push(page);
    return [];
  }, 2);
  expect(items).toEqual([]);
  expect(calls).toEqual([1]);
});

test("a reader that always returns perPage items throws page_limit and is not called with 21", async () => {
  const calls: number[] = [];
  const perPage = 2;
  const error = await errorFromPaginate(async (page) => {
    calls.push(page);
    return Array.from({ length: perPage }, () => page);
  }, perPage);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "page_limit",
    message: "page limit",
  });
  expect(calls.includes(21)).toBe(false);
  expect(calls).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
});

async function errorFromPaginate<T>(
  readPage: (page: number) => Promise<readonly T[]>,
  perPage: number,
): Promise<unknown> {
  try {
    await paginateList(readPage, perPage);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
