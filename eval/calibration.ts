import { readFileSync } from "node:fs";
import type { Finding } from "../src/execution/contracts.ts";
import { EVAL_CASES, type EvalCase } from "./fixtures.ts";
import type { CalibrationExample } from "./judge.ts";

/**
 * Hand-labelled calibration set for the judge. Labels are human judgments about
 * whether a candidate finding identifies the expected defect; they are NOT
 * derived from the deterministic scorer (that would be circular).
 */

export type CalibrationLabel = {
  caseId: string;
  finding: Finding;
  gold: "match" | "no_match";
  rationale: string;
};

export type CalibrationLabelFile = {
  schemaVersion: 1;
  labels: CalibrationLabel[];
};

export const DEFAULT_CALIBRATION_LABELS_PATH = new URL("./calibration/labels.json", import.meta.url);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCalibrationLabels(
  raw: unknown,
  cases: readonly EvalCase[] = EVAL_CASES,
): CalibrationExample[] {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.labels)) {
    throw new Error("calibration labels must be {schemaVersion: 1, labels: [...]}");
  }
  const byId = new Map(cases.map((evalCase) => [evalCase.id, evalCase]));
  return raw.labels.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`label ${index} must be an object`);
    const caseId = entry.caseId;
    if (typeof caseId !== "string") throw new Error(`label ${index} is missing caseId`);
    const evalCase = byId.get(caseId);
    if (!evalCase) throw new Error(`label ${index} references unknown case "${caseId}"`);
    const expected = evalCase.expectedFindings[0];
    if (!expected) throw new Error(`label ${index}: case "${caseId}" has no expected finding`);
    const gold = entry.gold;
    if (gold !== "match" && gold !== "no_match") {
      throw new Error(`label ${index} has invalid gold "${String(gold)}"`);
    }
    if (typeof entry.rationale !== "string" || entry.rationale.trim().length < 10) {
      throw new Error(`label ${index} needs a rationale`);
    }
    const finding = entry.finding;
    if (
      !isRecord(finding) ||
      typeof finding.path !== "string" ||
      typeof finding.line !== "number" ||
      typeof finding.body !== "string" ||
      (finding.severity !== "low" && finding.severity !== "medium" && finding.severity !== "high")
    ) {
      throw new Error(`label ${index} has an invalid finding`);
    }
    return {
      input: {
        taskId: caseId,
        findingIndex: 0,
        expectedIndex: 0,
        expected,
        finding: finding as Finding,
        patch: evalCase.snapshot.files.find((file) => file.path === finding.path)?.patch ?? "",
      },
      gold,
      rationale: entry.rationale,
    };
  });
}

export function loadCalibrationExamples(
  path: string | URL = DEFAULT_CALIBRATION_LABELS_PATH,
): CalibrationExample[] {
  return parseCalibrationLabels(JSON.parse(readFileSync(path, "utf8")) as unknown);
}
