import type { Finding, SnapshotFile } from "../execution/contracts.ts";
import type { GradeLetter } from "./mdxcn/strivon-components.ts";
import type { RiskCategory } from "./risk-profile.ts";

export type FileGrade = {
  path: string;
  grade: GradeLetter;
  reason: string;
  additions: number;
  deletions: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  isTest: boolean;
};

export type MergeSignal = {
  score: number;
  grade: GradeLetter;
  verdict: "ready" | "review_advised" | "changes_requested";
  verdictLabel: string;
  filesCount: number;
  additions: number;
  deletions: number;
  testFilesCount: number;
  riskTags: string[];
  fileGrades: FileGrade[];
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

function isTestFile(path: string): boolean {
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /_test\.(go|py|rs)$/i.test(path) ||
    path.includes("/__tests__/") ||
    path.startsWith("tests/")
  );
}

function isSecuritySensitivePath(path: string): boolean {
  return /(auth|oauth|jwt|session|crypto|secret|permission|acl|rbac|security|webhook|proxy|ssrf)/i.test(
    path,
  );
}

function scoreToGrade(score: number): GradeLetter {
  if (score >= 97) return "A+";
  if (score >= 92) return "A";
  if (score >= 86) return "A-";
  if (score >= 80) return "B+";
  if (score >= 72) return "B";
  if (score >= 65) return "B-";
  if (score >= 58) return "C+";
  if (score >= 48) return "C";
  if (score >= 30) return "D";
  return "F";
}

function capGrade(current: GradeLetter, maxAllowed: GradeLetter): GradeLetter {
  return gradeRank[current] <= gradeRank[maxAllowed] ? current : maxAllowed;
}

/**
 * Computes a deterministic Merge Signal (0-100 + Grade A+-F) and per-file grades
 * strictly from observed findings, diff churn, test coverage, and risk signals.
 */
export function computeMergeSignal(options: {
  files: readonly SnapshotFile[];
  findings: readonly Finding[];
  riskCategories: readonly RiskCategory[];
  riskTags?: readonly string[];
  partial: boolean;
}): MergeSignal {
  const { files, findings, riskCategories, partial } = options;
  const additions = files.reduce((s, f) => s + (f.additions ?? 0), 0);
  const deletions = files.reduce((s, f) => s + (f.deletions ?? 0), 0);
  const testFilesCount = files.filter((f) => isTestFile(f.path)).length;

  let highTotal = 0;
  let mediumTotal = 0;
  let lowTotal = 0;
  let hasHighSecurity = false;

  const byFile = new Map<string, Finding[]>();
  for (const finding of findings) {
    const list = byFile.get(finding.path) ?? [];
    list.push(finding);
    byFile.set(finding.path, list);
    if (finding.severity === "high") {
      highTotal++;
      if (isSecuritySensitivePath(finding.path) || riskCategories.includes("security_auth")) {
        hasHighSecurity = true;
      }
    } else if (finding.severity === "medium") {
      mediumTotal++;
    } else {
      lowTotal++;
    }
  }

  let score = 100;
  score -= highTotal * 24;
  score -= mediumTotal * 10;
  score -= lowTotal * 4;
  if (riskCategories.includes("test_gaps")) score -= 6;
  if (
    (riskCategories.includes("security_auth") || riskCategories.includes("concurrency_state")) &&
    testFilesCount === 0
  ) {
    score -= 8;
  }
  if (partial) score -= 8;
  score = Math.max(5, Math.min(100, score));

  let grade = scoreToGrade(score);
  if (hasHighSecurity) grade = capGrade(grade, "F");
  else if (highTotal >= 1) grade = capGrade(grade, "D");
  else if (mediumTotal >= 2) grade = capGrade(grade, "C+");
  else if (mediumTotal === 1) grade = capGrade(grade, "B+");
  else if (lowTotal >= 1) grade = capGrade(grade, "A-");

  const verdict: MergeSignal["verdict"] =
    highTotal > 0 ? "changes_requested" : mediumTotal > 0 || partial ? "review_advised" : "ready";
  const verdictLabel =
    verdict === "changes_requested"
      ? "Attention Required"
      : verdict === "review_advised"
        ? "Review Advised"
        : "Looks Ready";

  const fileGrades: FileGrade[] = files.map((file) => {
    const list = byFile.get(file.path) ?? [];
    const h = list.filter((f) => f.severity === "high").length;
    const m = list.filter((f) => f.severity === "medium").length;
    const l = list.filter((f) => f.severity === "low").length;
    const add = file.additions ?? 0;
    const del = file.deletions ?? 0;
    const isTest = isTestFile(file.path);

    let fileScore = 96;
    fileScore -= h * 35 + m * 16 + l * 6;
    if (add + del > 250) fileScore -= 6;
    if (isSecuritySensitivePath(file.path) && testFilesCount === 0 && !isTest) fileScore -= 8;
    fileScore = Math.max(10, Math.min(100, fileScore));

    let fGrade = scoreToGrade(fileScore);
    if (h > 0 && isSecuritySensitivePath(file.path)) fGrade = capGrade(fGrade, "F");
    else if (h > 0) fGrade = capGrade(fGrade, "D");
    else if (m >= 2) fGrade = capGrade(fGrade, "C");
    else if (m === 1) fGrade = capGrade(fGrade, "B");
    else if (l >= 1) fGrade = capGrade(fGrade, "B+");
    else if (isTest) fGrade = "A";

    const reason =
      h > 0
        ? `${h} high finding${h === 1 ? "" : "s"}`
        : m > 0
          ? `${m} medium finding${m === 1 ? "" : "s"}`
          : l > 0
            ? `${l} low finding${l === 1 ? "" : "s"}`
            : isTest
              ? "test coverage updated"
              : `${file.status ?? "modified"} cleanly`;

    return {
      path: file.path,
      grade: fGrade,
      reason,
      additions: add,
      deletions: del,
      highCount: h,
      mediumCount: m,
      lowCount: l,
      isTest,
    };
  });

  // Prioritize files needing attention first, then non-test files by churn.
  fileGrades.sort((a, b) => {
    const gDiff = gradeRank[a.grade] - gradeRank[b.grade];
    if (gDiff !== 0) return gDiff;
    if (a.isTest !== b.isTest) return a.isTest ? 1 : -1;
    return b.additions + b.deletions - (a.additions + a.deletions);
  });

  return {
    score,
    grade,
    verdict,
    verdictLabel,
    filesCount: files.length,
    additions,
    deletions,
    testFilesCount,
    riskTags: options.riskTags ? [...options.riskTags] : [...riskCategories],
    fileGrades,
  };
}
