import { expect, test } from "vitest";
import { splitFileLines, windowLines } from "./lines.ts";

test("splitFileLines avoids a phantom final line and handles CRLF", () => {
  expect(splitFileLines("")).toEqual([]);
  expect(splitFileLines("a\nb\n")).toEqual(["a", "b"]);
  expect(splitFileLines("a\nb")).toEqual(["a", "b"]);
  expect(splitFileLines("a\r\nb\r\n")).toEqual(["a", "b"]);
  expect(splitFileLines("a\rb")).toEqual(["a", "b"]);
  expect(splitFileLines("a\n\n")).toEqual(["a", ""]);
});

test("windowLines numbers blank lines and preserves the requested window", () => {
  const window = windowLines("a\n\nc\nd\n", 2, 3);
  expect(window).toMatchObject({
    totalLines: 4,
    startLine: 2,
    endLine: 3,
    truncated: true,
    beyondEof: false,
  });
  expect(window.rows).toEqual([
    { line: 2, text: "" },
    { line: 3, text: "c" },
  ]);
});

test("windowLines never clamps a nonexistent start to another line", () => {
  const window = windowLines("a\nb", 5, 9);
  expect(window).toMatchObject({
    totalLines: 2,
    startLine: 5,
    endLine: 5,
    rows: [],
    beyondEof: true,
    truncated: false,
  });
  expect(windowLines("", 1)).toMatchObject({
    totalLines: 0,
    rows: [],
    beyondEof: false,
    truncated: false,
  });
});

test("windowLines reports truncation only when lines remain after the window", () => {
  const whole = windowLines("a\nb", 1, 1_000);
  expect(whole).toMatchObject({ startLine: 1, endLine: 2, truncated: false, beyondEof: false });

  const clamped = windowLines("a\nb\nc", 1, 1_000, 2);
  expect(clamped).toMatchObject({ endLine: 2, truncated: true });
  expect(clamped.rows).toEqual([
    { line: 1, text: "a" },
    { line: 2, text: "b" },
  ]);
});

test("windowLines keeps an explicit narrower end and floors fractional input", () => {
  expect(windowLines("a\nb\nc", 1.9, 2.9)).toMatchObject({ startLine: 1, endLine: 2 });
  expect(windowLines("a\nb\nc", 2, 1)).toMatchObject({ startLine: 2, endLine: 2 });
});
