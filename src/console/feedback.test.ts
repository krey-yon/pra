import { expect, test, vi } from "vitest";
import type { Pool } from "pg";
import { ConsoleQueries } from "./queries.ts";

test("feedbackScores aggregates resolution and dismissal rates per repo and model", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return {
        rows: [
          {
            owner: "acme",
            repository: "repo",
            model: "resolved-model",
            resolved: 3,
            dismissed: 1,
            open: 2,
            total: 6,
          },
          {
            owner: "acme",
            repository: "other",
            model: "resolved-model",
            resolved: 1,
            dismissed: 3,
            open: 0,
            total: 4,
          },
          {
            owner: "acme",
            repository: "repo",
            model: "other-model",
            resolved: 2,
            dismissed: 0,
            open: 1,
            total: 3,
          },
        ],
        rowCount: 3,
      };
    }),
  } as unknown as Pool;
  const model = new ConsoleQueries(pool);
  const feedback = await model.feedbackScores("org-1", 14);
  expect(queries[0]?.sql).toContain("FROM strivon.pr_finding_memory m");
  expect(queries[0]?.params).toEqual(["org-1", 14]);
  expect(feedback).toMatchObject({
    resolved: 6,
    dismissed: 4,
    open: 3,
    resolutionRate: 0.6,
    dismissalRate: 0.4,
  });
  expect(feedback.byRepo).toHaveLength(3);
  expect(feedback.byRepo[0]).toMatchObject({
    owner: "acme",
    repository: "repo",
    model: "resolved-model",
    resolutionRate: 0.75,
    dismissalRate: 0.25,
  });
  const resolvedModel = feedback.byModel.find((entry) => entry.model === "resolved-model");
  expect(resolvedModel).toMatchObject({
    resolved: 4,
    dismissed: 4,
    open: 2,
    total: 10,
    resolutionRate: 0.5,
    dismissalRate: 0.5,
  });
});
