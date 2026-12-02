import { expect, test } from "vitest";
import { GITHUB_MAX_INNER, widthOf } from "./frame.ts";
import {
  asciiCheck,
  asciiCompare,
  asciiDiff,
  asciiMeter,
  asciiRank,
  asciiSpark,
  asciiSpec,
  asciiTable,
  asciiTimeline,
  asciiTree,
} from "./graphs.ts";

test("all mdxcn graph renderers stay within GitHub 68-column width cap", () => {
  const outputs = [
    asciiMeter({ title: "coverage", value: 0.88, caption: "all critical checks verified" }),
    asciiRank({
      title: "churn",
      items: [
        { label: "src/auth.ts", value: 84 },
        { label: "src/worker.ts", value: 42 },
      ],
    }),
    asciiSpark({ title: "trend", data: [2, 5, 4, 8, 9], caption: "last 5 commits" }),
    asciiDiff({
      title: "delta",
      rows: [
        { label: "added", value: "+120", sign: "add" },
        { label: "removed", value: "-18", sign: "remove" },
      ],
      footer: { label: "net", value: "+102", sign: "keep" },
    }),
    asciiTimeline({
      title: "walkthrough",
      events: [
        { date: "step 1", label: "validate payload", state: "done", note: "hmac checked" },
        { date: "step 2", label: "enqueue run", state: "now" },
        { date: "step 3", label: "publish review", state: "next" },
      ],
    }),
    asciiCheck({
      title: "checks",
      items: [
        { label: "typecheck", done: true },
        { label: "security boundary", done: false, note: "needs guard" },
      ],
    }),
    asciiTree({
      title: "module tree",
      root: "src/agent/",
      nodes: [
        { label: "agent.service.ts", note: "wires prepareStep" },
        {
          label: "artifacts.ts",
          note: "extractors",
          children: [{ label: "artifacts.test.ts", note: "unit tests" }],
        },
      ],
    }),
    asciiSpec({
      title: "spec",
      rows: [
        { label: "Model", value: "claude-sonnet" },
        { label: "Commit", value: "2d2d0e5" },
      ],
    }),
    asciiTable({
      title: "files",
      headers: ["File", "Add", "Del"],
      rows: [["src/a.ts", "+12", "-3"]],
      footer: ["Total", "+12", "-3"],
    }),
    asciiCompare({
      title: "matrix",
      columns: ["before", "after"],
      rows: [{ label: "auth guard", values: [false, true] }],
    }),
  ];

  for (const figure of outputs) {
    for (const line of figure.split("\n")) {
      expect(widthOf(line)).toBeLessThanOrEqual(GITHUB_MAX_INNER + 4);
    }
  }
});

test("asciiTimeline renders semantic state glyphs", () => {
  const out = asciiTimeline({
    title: "flow",
    events: [
      { date: "a", label: "one", state: "done" },
      { date: "b", label: "two", state: "now" },
      { date: "c", label: "three", state: "next" },
    ],
  });
  expect(out).toContain("●  a  one");
  expect(out).toContain("◐  b  two");
  expect(out).toContain("○  c  three");
});
