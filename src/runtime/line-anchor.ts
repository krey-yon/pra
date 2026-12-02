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
): { body: string; findings: Finding[] } {
  let value: unknown;
  try {
    value = extractJsonObject(text);
  } catch {
    throw outputError();
  }
  if (
    !record(value) ||
    typeof value.summary !== "string" ||
    !value.summary.trim() ||
    value.summary.length > 12_000 ||
    !Array.isArray(value.findings)
  ) {
    throw outputError();
  }
  if (value.findings.length > 20 && maxFindings <= 20) {
    // Preserve strict cap unless explicitly clamped downstream; still guard runaway payloads.
    if (value.findings.length > 40) throw outputError();
  }

  const findings: Finding[] = [];
  const seen = new Set<string>();
  const normalizedFileMap = new Map<string, SnapshotFile>();
  for (const file of files) {
    normalizedFileMap.set(file.path, file);
    normalizedFileMap.set(file.path.replace(/^\.\//, ""), file);
  }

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
      throw outputError();
    }

    const normalizedPath = rawFinding.path.replace(/^\.\//, "");
    const targetFile =
      normalizedFileMap.get(rawFinding.path) ?? normalizedFileMap.get(normalizedPath);
    if (!targetFile) {
      throw new AppError(
        "invalid_model_output",
        "model finding is not anchored to an available changed line",
      );
    }

    const anchoredLine = resolveHunkLine(targetFile, rawFinding.line);
    if (anchoredLine === null) {
      throw new AppError(
        "invalid_model_output",
        "model finding is not anchored to an available changed line",
      );
    }

    const cleanedBody = cleanHtmlComments(rawFinding.body).trim();
    if (!cleanedBody) throw outputError();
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

  const summary = cleanHtmlComments(value.summary).trim();
  if (!summary) throw outputError();
  return { body: summary, findings };
}

/**
 * Matches either an added line or a right-side context line present inside the
 * file's GitHub diff hunks (both are valid `side: "RIGHT"` comment anchors).
 */
function resolveHunkLine(file: SnapshotFile, requestedLine: number): number | null {
  if (file.changedLines.includes(requestedLine)) return requestedLine;
  if (file.hunkRightLines && file.hunkRightLines.includes(requestedLine)) {
    return requestedLine;
  }
  return null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function outputError(): AppError {
  return new AppError("invalid_model_output", "model returned invalid structured output");
}
