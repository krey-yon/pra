import { AppError } from "../errors/app-error.ts";
import type {
  ExternalStaticAlert,
  Finding,
  SarifAdjudicationItem,
  SarifAdjudicationSummary,
  SnapshotFile,
} from "../execution/contracts.ts";
import { neutralizeTagOpeners, sliceCodePoints } from "./tools/render.ts";
import { validateRepoPath } from "./tools/validate.ts";

export const MAX_SARIF_BYTES = 5 * 1024 * 1024;
export const MAX_SARIF_ALERTS = 50;
const MAX_DIFF_ALERTS = 25;
const MAX_PROMPT_CHARS = 4_000;
const MAX_TOOL_NAME_CHARS = 64;
const MAX_RULE_ID_CHARS = 120;
const MAX_MESSAGE_CHARS = 600;
const HUNK_PROXIMITY_LINES = 5;

const SEVERITY_RANK: Record<Finding["severity"], number> = {
  low: 0,
  medium: 1,
  high: 2,
};

const SARIF_TAG_RE = /<\/?static_analysis_alerts(?=[\s/>]|$)/gi;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapSarifLevel(level: unknown): Finding["severity"] {
  if (typeof level !== "string") return "medium";
  switch (level.toLowerCase()) {
    case "error":
      return "high";
    case "warning":
      return "medium";
    case "note":
    case "none":
      return "low";
    default:
      return "medium";
  }
}

function normalizeAlertPath(rawUri: string): string | null {
  if (/^file:\/\//i.test(rawUri)) return null;
  const candidate = rawUri.startsWith("./") ? rawUri.slice(2) : rawUri;
  if (candidate.endsWith("/")) return null;
  const validated = validateRepoPath(candidate);
  return validated.ok ? validated.path : null;
}

function normalizeRelativePath(path: string): string {
  return path.startsWith("./") ? path.slice(2) : path;
}

function buildRuleDefaultLevels(driver: Record<string, unknown> | null): Map<string, string> {
  const levels = new Map<string, string>();
  const rules = driver?.rules;
  if (!Array.isArray(rules)) return levels;
  for (const rule of rules) {
    if (!isRecord(rule) || typeof rule.id !== "string") continue;
    const defaultConfig = isRecord(rule.defaultConfiguration) ? rule.defaultConfiguration : null;
    if (typeof defaultConfig?.level === "string") {
      levels.set(rule.id, defaultConfig.level);
    }
  }
  return levels;
}

export function parseSarifLog(rawJson: string): ExternalStaticAlert[] {
  if (Buffer.byteLength(rawJson, "utf8") > MAX_SARIF_BYTES) {
    throw new AppError("invalid_sarif", `SARIF payload exceeds ${MAX_SARIF_BYTES} bytes`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new AppError("invalid_sarif", "Invalid SARIF JSON");
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.runs)) {
    throw new AppError("invalid_sarif", "Invalid SARIF JSON");
  }

  const deduped = new Map<string, ExternalStaticAlert>();

  for (const run of parsed.runs) {
    if (!isRecord(run)) continue;
    const tool = isRecord(run.tool) ? run.tool : null;
    const driver = tool && isRecord(tool.driver) ? tool.driver : null;
    const rawToolName =
      typeof driver?.name === "string" && driver.name.trim().length > 0
        ? driver.name.trim()
        : "scanner";
    const toolName = rawToolName.slice(0, MAX_TOOL_NAME_CHARS);
    const ruleDefaultLevels = buildRuleDefaultLevels(driver);

    if (!Array.isArray(run.results)) continue;

    for (const result of run.results) {
      if (!isRecord(result)) continue;
      const rawRuleId =
        typeof result.ruleId === "string" && result.ruleId.trim().length > 0
          ? result.ruleId.trim()
          : "unknown";
      const ruleId = rawRuleId.slice(0, MAX_RULE_ID_CHARS);
      const level = result.level ?? ruleDefaultLevels.get(rawRuleId);
      const severity = mapSarifLevel(level);

      const messageObj = isRecord(result.message) ? result.message : null;
      const message =
        typeof messageObj?.text === "string"
          ? messageObj.text.trim().slice(0, MAX_MESSAGE_CHARS)
          : "";
      if (!message) continue;

      const firstLocation =
        Array.isArray(result.locations) && isRecord(result.locations[0])
          ? result.locations[0]
          : null;
      const loc =
        firstLocation && isRecord(firstLocation.physicalLocation)
          ? firstLocation.physicalLocation
          : null;
      if (!loc) continue;

      const artifactLocation = isRecord(loc.artifactLocation) ? loc.artifactLocation : null;
      if (typeof artifactLocation?.uri !== "string") continue;
      const path = normalizeAlertPath(artifactLocation.uri);
      if (!path) continue;

      const region = isRecord(loc.region) ? loc.region : null;
      const startLine = region?.startLine;
      if (typeof startLine !== "number" || !Number.isSafeInteger(startLine) || startLine < 1) {
        continue;
      }
      const rawEndLine = region?.endLine;
      const endLine =
        typeof rawEndLine === "number" &&
        Number.isSafeInteger(rawEndLine) &&
        rawEndLine >= startLine
          ? rawEndLine
          : undefined;

      const alert: ExternalStaticAlert = {
        tool: toolName,
        ruleId,
        path,
        line: startLine,
        ...(endLine !== undefined ? { endLine } : {}),
        severity,
        message,
      };

      const key = `${path}\0${startLine}\0${ruleId}`;
      const existing = deduped.get(key);
      if (!existing || SEVERITY_RANK[alert.severity] > SEVERITY_RANK[existing.severity]) {
        deduped.set(key, alert);
      }
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => {
      const severityDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
      if (severityDiff !== 0) return severityDiff;
      if (a.path !== b.path) return a.path < b.path ? -1 : 1;
      return a.line - b.line;
    })
    .slice(0, MAX_SARIF_ALERTS);
}

export function filterSarifAlertsForDiff(
  alerts: readonly ExternalStaticAlert[],
  files: readonly Pick<SnapshotFile, "path" | "hunkRightLines" | "changedLines">[],
): ExternalStaticAlert[] {
  const fileLines = new Map<string, readonly number[]>();
  for (const file of files) {
    fileLines.set(normalizeRelativePath(file.path), file.hunkRightLines ?? file.changedLines);
  }

  const matched: Array<{ alert: ExternalStaticAlert; adjacent: boolean }> = [];
  for (const alert of alerts) {
    const anchorLines = fileLines.get(normalizeRelativePath(alert.path));
    if (!anchorLines) continue;
    const adjacent = anchorLines.some((line) => Math.abs(line - alert.line) <= HUNK_PROXIMITY_LINES);
    matched.push({ alert, adjacent });
  }

  matched.sort((a, b) => Number(b.adjacent) - Number(a.adjacent));
  return matched.slice(0, MAX_DIFF_ALERTS).map((entry) => entry.alert);
}

function sanitizeInlineField(text: string): string {
  return text.replace(/[\r\n]+/g, " ").trim();
}

export function formatSarifAlertsForPrompt(alerts: readonly ExternalStaticAlert[]): string {
  if (alerts.length === 0) return "";
  const lines = alerts.map((alert) => {
    const tool = sanitizeInlineField(alert.tool);
    const ruleId = sanitizeInlineField(alert.ruleId);
    const message = sanitizeInlineField(alert.message);
    return `- [${alert.severity}/${tool}/${ruleId}] ${alert.path}:${alert.line} — ${message}`;
  });
  const neutralized = neutralizeTagOpeners(lines.join("\n")).replace(
    SARIF_TAG_RE,
    (match) => `\\u003c${match.slice(1)}`,
  );
  const inner = sliceCodePoints(neutralized, MAX_PROMPT_CHARS);
  return `<static_analysis_alerts>\n${inner}\n</static_analysis_alerts>`;
}

export function adjudicateSarifAlerts(
  alerts: readonly ExternalStaticAlert[],
  findings: readonly Finding[],
): SarifAdjudicationSummary {
  const items: SarifAdjudicationItem[] = [];
  let confirmedCount = 0;

  for (const alert of alerts) {
    const alertPath = normalizeRelativePath(alert.path);
    const matched = findings.find((finding) => {
      if (normalizeRelativePath(finding.path) !== alertPath) return false;
      if (Math.abs(finding.line - alert.line) <= HUNK_PROXIMITY_LINES) return true;
      if (finding.startLine !== undefined) {
        return alert.line >= finding.startLine - 2 && alert.line <= finding.line + 2;
      }
      return false;
    });

    if (matched) {
      confirmedCount++;
      items.push({
        tool: alert.tool,
        ruleId: alert.ruleId,
        path: alert.path,
        line: alert.line,
        severity: alert.severity,
        status: "confirmed",
        matchedFindingLine: matched.line,
      });
    } else {
      items.push({
        tool: alert.tool,
        ruleId: alert.ruleId,
        path: alert.path,
        line: alert.line,
        severity: alert.severity,
        status: "uncorroborated",
      });
    }
  }

  return {
    totalAlerts: items.length,
    confirmedCount,
    uncorroboratedCount: items.length - confirmedCount,
    items,
  };
}
