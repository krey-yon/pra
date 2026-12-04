import { AppError } from "../errors/app-error.ts";
import type { Finding, SnapshotFile } from "../execution/contracts.ts";

export function cleanHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "");
}

/**
 * Parses model output that should be a JSON object, tolerating accidental markdown
 * fences or brief leading/trailing commentary around the JSON object.
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fence wrapper if present.
    const fenced = /```(?:json)?\s*\n?([\s\S]*?)\n?```/i.exec(trimmed);
    if (fenced) {
      try {
        return JSON.parse(fenced[1]!.trim());
      } catch {
        // Fall through to balanced brace scan.
      }
    }
    const start = trimmed.indexOf("{");
    if (start === -1) throw outputError();
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(trimmed.slice(start, i + 1));
          } catch {
            throw outputError();
          }
        }
      }
    }
    throw outputError();
  }
}

export function parseAndAnchorReview(
  text: string,
  files: SnapshotFile[],
  maxFindings = 20,
  options: { allowPartialDrop?: boolean } = {},
): { body: string; findings: Finding[] } {
  let value: unknown;
  try {
    value = extractJsonObject(text);
  } catch {
    throw outputError("malformed JSON object");
  }
  if (
    !record(value) ||
    typeof value.summary !== "string" ||
    !value.summary.trim() ||
    value.summary.length > 12_000 ||
    !Array.isArray(value.findings)
  ) {
    throw outputError("missing non-empty summary string or findings array");
  }
  if (value.findings.length > 20 && maxFindings <= 20) {
    // Preserve strict cap unless explicitly clamped downstream; still guard runaway payloads.
    if (value.findings.length > 40) throw outputError("findings array exceeds maximum limit");
  }

  const allowPartialDrop = options.allowPartialDrop === true;
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const normalizedFileMap = new Map<string, SnapshotFile>();
  for (const file of files) {
    normalizedFileMap.set(file.path, file);
    normalizedFileMap.set(file.path.replace(/^\.\//, ""), file);
  }

  let firstAnchorFailure: string | undefined;

  for (const rawFinding of value.findings.slice(0, maxFindings)) {
    if (
      !record(rawFinding) ||
      typeof rawFinding.path !== "string" ||
      typeof rawFinding.line !== "number" ||
      !Number.isSafeInteger(rawFinding.line) ||
      typeof rawFinding.body !== "string" ||
      !rawFinding.body.trim() ||
      rawFinding.body.length > 4_000 ||
      typeof rawFinding.severity !== "string" ||
      !["low", "medium", "high"].includes(rawFinding.severity)
    ) {
      throw outputError(
        "invalid finding fields (expected path, integer line, non-empty body, and severity low|medium|high)",
      );
    }

    const normalizedPath = rawFinding.path.replace(/^\.\//, "");
    const targetFile =
      normalizedFileMap.get(rawFinding.path) ?? normalizedFileMap.get(normalizedPath);
    if (!targetFile) {
      const detail = `${rawFinding.path.slice(0, 120)}:${rawFinding.line}`;
      if (allowPartialDrop) {
        firstAnchorFailure ??= detail;
        continue;
      }
      throw anchorError(detail);
    }

    const anchoredLine = resolveHunkLine(targetFile, rawFinding.line);
    if (anchoredLine === null) {
      const detail = `${targetFile.path.slice(0, 120)}:${rawFinding.line}`;
      if (allowPartialDrop) {
        firstAnchorFailure ??= detail;
        continue;
      }
      throw anchorError(detail);
    }

    const cleanedBody = cleanHtmlComments(rawFinding.body).trim();
    if (!cleanedBody) throw outputError("empty finding body after HTML comment removal");
    const title =
      typeof rawFinding.title === "string"
        ? cleanHtmlComments(rawFinding.title).replace(/\s+/g, " ").trim().slice(0, 100)
        : "";
    const category =
      typeof rawFinding.category === "string"
        ? cleanHtmlComments(rawFinding.category)
            .replace(/[^a-zA-Z0-9_-]/g, "")
            .toLowerCase()
            .slice(0, 32)
        : "";
    const key = `${targetFile.path}:${anchoredLine}:${cleanedBody}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push({
        path: targetFile.path,
        line: anchoredLine,
        body: cleanedBody,
        severity: rawFinding.severity as Finding["severity"],
        ...(title ? { title } : {}),
        ...(category ? { category } : {}),
      });
    }
  }

  if (allowPartialDrop && value.findings.length > 0 && findings.length === 0) {
    throw anchorError(firstAnchorFailure);
  }

  const summary = cleanHtmlComments(value.summary).trim();
  if (!summary) throw outputError("empty summary after HTML comment removal");
  return { body: summary, findings };
}

const MAX_LINE_SNAP_DISTANCE = 3;

/**
 * Matches either an added line or a right-side context line present inside the
 * file's GitHub diff hunks (both are valid `side: "RIGHT"` comment anchors),
 * snapping off-by-a-few-lines predictions within +-3 lines of an active hunk line.
 */
function resolveHunkLine(file: SnapshotFile, requestedLine: number): number | null {
  if (file.changedLines.includes(requestedLine)) return requestedLine;
  if (file.hunkRightLines?.includes(requestedLine)) {
    return requestedLine;
  }

  let bestLine: number | null = null;
  let bestDist = MAX_LINE_SNAP_DISTANCE + 1;
  let bestIsChanged = false;

  const consider = (line: number, isChanged: boolean) => {
    const dist = Math.abs(line - requestedLine);
    if (dist > MAX_LINE_SNAP_DISTANCE) return;
    if (
      dist < bestDist ||
      (dist === bestDist && isChanged && !bestIsChanged) ||
      (dist === bestDist && isChanged === bestIsChanged && (bestLine === null || line < bestLine))
    ) {
      bestLine = line;
      bestDist = dist;
      bestIsChanged = isChanged;
    }
  };

  for (const line of file.changedLines) consider(line, true);
  for (const line of file.hunkRightLines ?? []) consider(line, false);

  return bestLine;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function anchorError(detail?: string): AppError {
  return new AppError(
    "invalid_model_output",
    detail
      ? `model finding is not anchored to an available changed line (${detail})`
      : "model finding is not anchored to an available changed line",
  );
}

function outputError(detail?: string): AppError {
  return new AppError(
    "invalid_model_output",
    detail
      ? `model returned invalid structured output: ${detail}`
      : "model returned invalid structured output",
  );
}
