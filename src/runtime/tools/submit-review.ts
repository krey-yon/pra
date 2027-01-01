import { Type, type Tool } from "@earendil-works/pi-ai";
import { AppError } from "../../errors/app-error.ts";
import type { SnapshotFile } from "../../execution/contracts.ts";
import type { EvidenceLedger } from "../evidence-ledger.ts";
import { formatCommentableRanges, parseAndAnchorReview } from "../line-anchor.ts";

export const SUBMIT_REVIEW_TOOL_NAME = "submit_review";

const submitReviewFindingParameters = Type.Object(
  {
    path: Type.String({
      description: "Exact repository-relative file path.",
      minLength: 1,
      maxLength: 1_000,
    }),
    line: Type.Integer({
      description: "1-based RIGHT-side line anchor for the finding.",
      minimum: 1,
    }),
    startLine: Type.Optional(
      Type.Integer({
        description:
          "Optional 1-based start line for a contiguous multi-line suggestion inside one hunk; omit for single-line findings.",
        minimum: 1,
      }),
    ),
    title: Type.Optional(
      Type.String({
        description: "Optional short 3-6 word headline.",
        maxLength: 100,
      }),
    ),
    category: Type.Optional(
      Type.String({
        description: "Optional finding category (e.g. security, concurrency, reliability, contract).",
        maxLength: 32,
      }),
    ),
    body: Type.String({
      description: "Causal evidence, failure impact, and concrete fix.",
      minLength: 1,
      maxLength: 4_000,
    }),
    severity: Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")], {
      description: "Finding severity calibrated to real impact.",
    }),
  },
  { additionalProperties: false },
);

export const submitReviewParameters = Type.Object(
  {
    summary: Type.String({
      description: "Concise 2-4 sentence Markdown overview of what changed and key risk.",
      minLength: 1,
      maxLength: 12_000,
    }),
    findings: Type.Array(submitReviewFindingParameters, {
      description: "Anchored findings backed by delivered diff hunks or read_file evidence.",
      maxItems: 40,
    }),
  },
  { additionalProperties: false },
);

export const SUBMIT_REVIEW_TOOL: Tool = {
  name: SUBMIT_REVIEW_TOOL_NAME,
  description:
    "Submit the final structured code review with a summary and anchored findings. Rejects invalid anchors or unsupported evidence with repair hints.",
  parameters: submitReviewParameters,
};

export type ReservedTerminalTool = {
  tool: Tool;
  accept(
    args: unknown,
    context?: { evidenceLedger?: EvidenceLedger },
  ): { ok: true; text: string } | { ok: false; message: string };
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function buildRepairMessage(
  headline: string,
  anchorFiles: readonly SnapshotFile[],
  evidenceLedger?: EvidenceLedger,
): string {
  const parts = [headline];
  const ranges = formatCommentableRanges(anchorFiles);
  if (ranges) {
    parts.push(`Commentable RIGHT-side diff ranges:\n${ranges}`);
  }
  if (evidenceLedger) {
    parts.push(`Delivered head-ref evidence ranges:\n${evidenceLedger.formatDeliveredSummary()}`);
  }
  return parts.join("\n\n");
}

export function createSubmitReviewTerminalTool(options: {
  anchorFiles: SnapshotFile[];
  maxFindings: number;
  allowOutOfDiff: boolean;
  evidenceLedger?: EvidenceLedger;
}): ReservedTerminalTool {
  return {
    tool: SUBMIT_REVIEW_TOOL,
    accept(args: unknown, context?: { evidenceLedger?: EvidenceLedger }) {
      const activeLedger = context?.evidenceLedger ?? options.evidenceLedger;
      if (
        !isPlainObject(args) ||
        typeof args.summary !== "string" ||
        !Array.isArray(args.findings)
      ) {
        return {
          ok: false,
          message: buildRepairMessage(
            "Invalid submit_review arguments: expected an object with string `summary` and array `findings`.",
            options.anchorFiles,
            activeLedger,
          ),
        };
      }

      let serialized: string;
      try {
        serialized = JSON.stringify(args);
      } catch {
        return {
          ok: false,
          message: buildRepairMessage(
            "Invalid submit_review arguments: payload could not be serialized as JSON.",
            options.anchorFiles,
            activeLedger,
          ),
        };
      }

      let parsed: ReturnType<typeof parseAndAnchorReview>;
      try {
        parsed = parseAndAnchorReview(serialized, options.anchorFiles, options.maxFindings, {
          allowPartialDrop: false,
          allowOutOfDiff: options.allowOutOfDiff,
        });
      } catch (err) {
        if (err instanceof AppError) {
          return {
            ok: false,
            message: buildRepairMessage(err.message, options.anchorFiles, activeLedger),
          };
        }
        throw err;
      }

      if (activeLedger) {
        const evidence = activeLedger.assertFindingsHaveEvidence(parsed.findings);
        if (evidence.rejected.length > 0) {
          const lines = evidence.rejected.map(
            (item) =>
              `- ${item.finding.path}:${item.finding.line} (${item.reason}): ${item.detail}`,
          );
          return {
            ok: false,
            message: buildRepairMessage(
              `One or more findings lacked delivered head-ref evidence:\n${lines.join("\n")}`,
              options.anchorFiles,
              activeLedger,
            ),
          };
        }
      }

      return {
        ok: true,
        text: JSON.stringify({
          summary: parsed.body,
          findings: parsed.findings,
        }),
      };
    },
  };
}
