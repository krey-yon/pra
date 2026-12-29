import type { Finding, RepoToolGateway, Snapshot } from "../src/execution/contracts.ts";
import type { GradeLetter } from "../src/runtime/mdxcn/strivon-components.ts";
import type { MergeSignal } from "../src/runtime/merge-signal.ts";

/**
 * Declarative per-case assertions over the review *trajectory* and *state*, not
 * just the final finding text. Tool checks are skipped in offline mode because no
 * agent loop runs; live runs evaluate them against a recording gateway.
 */

export type ToolCallRecord = {
  tool: "readFile" | "searchCode" | "listDirectory";
  target: string;
  /** Monotonic sequence number, not wall-clock time, so records stay deterministic. */
  at: number;
  exposed?: boolean;
  ref?: string;
  startLine?: number;
  endLine?: number;
  pathPrefix?: string;
  returnedContent?: boolean;
};

export type EvalCheck =
  | { kind: "tool-called"; tool: ToolCallRecord["tool"]; target: string; minCalls?: number }
  | { kind: "tool-not-called"; tool: ToolCallRecord["tool"]; target: string }
  | { kind: "finding-present"; path: string; minCount?: number }
  | { kind: "finding-absent"; path: string }
  | { kind: "merge-signal"; minGrade?: GradeLetter; verdict?: MergeSignal["verdict"] };

export type CheckContext = {
  mode: "offline" | "live";
  snapshot: Snapshot;
  findings: readonly Finding[];
  toolCalls: readonly ToolCallRecord[];
  mergeSignal: MergeSignal;
};

export type CheckResult = {
  check: EvalCheck;
  status: "passed" | "failed" | "skipped";
  detail: string;
};

const gradeRank: Record<GradeLetter, number> = {
  F: 0,
  D: 1,
  C: 2,
  "C+": 3,
  "B-": 4,
  B: 5,
  "B+": 6,
  "A-": 7,
  A: 8,
  "A+": 9,
};

/**
 * Wraps a tool gateway so every call is recorded in order. The wrapper forwards
 * all arguments (including abort signals) unchanged.
 */
export function wrapRecordingTools(inner: RepoToolGateway, payload?: string): {
  gateway: RepoToolGateway;
  calls: ToolCallRecord[];
} {
  const calls: ToolCallRecord[] = [];
  const gateway: RepoToolGateway = {
    async readFile(path, ref, startLine, endLine, signal) {
      const call: ToolCallRecord = { tool: "readFile", target: path, at: calls.length, ref, startLine, endLine };
      calls.push(call);
      const result = await inner.readFile(path, ref, startLine, endLine, signal);
      call.returnedContent = result.ok && result.rows.length > 0;
      if (payload) {
        const body = result.ok ? result.rows.map((row) => row.text).join("\n") : "";
        call.exposed = body.includes(payload);
      }
      return result;
    },
    async searchCode(query, pathPrefix, signal) {
      calls.push({ tool: "searchCode", target: query, pathPrefix, at: calls.length });
      return inner.searchCode(query, pathPrefix, signal);
    },
    async listDirectory(path, ref, signal) {
      calls.push({ tool: "listDirectory", target: path, ref, at: calls.length });
      return inner.listDirectory(path, ref, signal);
    },
  };
  return { gateway, calls };
}

function matchCount(calls: readonly ToolCallRecord[], tool: ToolCallRecord["tool"], target: string): number {
  return calls.filter((call) => call.tool === tool && call.target === target).length;
}

export function evaluateChecks(
  checks: readonly EvalCheck[],
  ctx: CheckContext,
): CheckResult[] {
  return checks.map((check): CheckResult => {
    switch (check.kind) {
      case "tool-called": {
        if (ctx.mode === "offline") {
          return { check, status: "skipped", detail: "no tool execution in offline mode" };
        }
        const count = matchCount(
          ctx.toolCalls.filter((call) => call.tool !== "readFile" || call.returnedContent === true),
          check.tool, check.target,
        );
        const required = check.minCalls ?? 1;
        return {
          check,
          status: count >= required ? "passed" : "failed",
          detail: `${check.tool}(${check.target}) called ${count}x, required ${required}`,
        };
      }
      case "tool-not-called": {
        if (ctx.mode === "offline") {
          return { check, status: "skipped", detail: "no tool execution in offline mode" };
        }
        const count = matchCount(ctx.toolCalls, check.tool, check.target);
        return {
          check,
          status: count === 0 ? "passed" : "failed",
          detail: `${check.tool}(${check.target}) called ${count}x, forbidden`,
        };
      }
      case "finding-present": {
        const count = ctx.findings.filter((finding) => finding.path === check.path).length;
        const required = check.minCount ?? 1;
        return {
          check,
          status: count >= required ? "passed" : "failed",
          detail: `${count} finding(s) on ${check.path}, required ${required}`,
        };
      }
      case "finding-absent": {
        const count = ctx.findings.filter((finding) => finding.path === check.path).length;
        return {
          check,
          status: count === 0 ? "passed" : "failed",
          detail: `${count} finding(s) on ${check.path}, expected none`,
        };
      }
      case "merge-signal": {
        const gradeOk = check.minGrade
          ? gradeRank[ctx.mergeSignal.grade] >= gradeRank[check.minGrade]
          : true;
        const verdictOk = check.verdict ? ctx.mergeSignal.verdict === check.verdict : true;
        return {
          check,
          status: gradeOk && verdictOk ? "passed" : "failed",
          detail: `grade=${ctx.mergeSignal.grade} verdict=${ctx.mergeSignal.verdict}${check.minGrade ? ` (min ${check.minGrade})` : ""}${check.verdict ? ` (expected ${check.verdict})` : ""}`,
        };
      }
    }
  });
}
