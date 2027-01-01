import type { Finding, GeneratedOutput } from "../execution/contracts.ts";

export type SarifLevel = "error" | "warning" | "note";

export type SarifLog = {
  version: "2.1.0";
  $schema: string;
  runs: [
    {
      tool: {
        driver: {
          name: string;
          version: string;
          informationUri: string;
          rules: {
            id: string;
            shortDescription: { text: string };
            defaultConfiguration: { level: SarifLevel };
          }[];
        };
      };
      results: {
        ruleId: string;
        level: SarifLevel;
        message: { text: string };
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: string };
              region: { startLine: number; endLine?: number };
            };
          },
        ];
      }[];
    },
  ];
};

const SARIF_SCHEMA_URL = "https://json.schemastore.org/sarif-2.1.0.json";

function severityToSarifLevel(severity: Finding["severity"]): SarifLevel {
  if (severity === "high") return "error";
  if (severity === "medium") return "warning";
  return "note";
}

function normalizeRuleId(category?: string): string {
  const slug = (category ?? "general")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `strivon/${slug || "general"}`;
}

function normalizeArtifactUri(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
}

/**
 * Serializes Strivon review findings into SARIF 2.1.0 for GitHub Code Scanning uploads.
 */
export function buildSarifLog(
  output: Pick<GeneratedOutput, "findings" | "observations" | "annotationFindings">,
  options: { toolVersion?: string } = {},
): SarifLog {
  const combined = [...(output.observations ?? output.findings), ...(output.annotationFindings ?? [])];
  const seen = new Set<string>();
  const rules = new Map<
    string,
    { id: string; shortDescription: { text: string }; defaultConfiguration: { level: SarifLevel } }
  >();
  const results: SarifLog["runs"][0]["results"] = [];

  for (const finding of combined) {
    const uri = normalizeArtifactUri(finding.path);
    if (!uri || !Number.isSafeInteger(finding.line) || finding.line < 1) continue;
    const dedupeKey = `${uri}\0${finding.line}\0${finding.title ?? ""}\0${finding.body}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const ruleId = normalizeRuleId(finding.category);
    const level = severityToSarifLevel(finding.severity);
    if (!rules.has(ruleId)) {
      const label = ruleId.slice("strivon/".length);
      rules.set(ruleId, {
        id: ruleId,
        shortDescription: { text: `Strivon ${label} review finding` },
        defaultConfiguration: { level },
      });
    }

    const messageText = finding.title
      ? `${finding.title.trim()}: ${finding.body.trim()}`
      : finding.body.trim();
    const hasValidRange =
      typeof finding.startLine === "number" &&
      Number.isSafeInteger(finding.startLine) &&
      finding.startLine >= 1 &&
      finding.startLine < finding.line;

    results.push({
      ruleId,
      level,
      message: { text: messageText.slice(0, 4_000) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri },
            region: hasValidRange
              ? { startLine: finding.startLine!, endLine: finding.line }
              : { startLine: finding.line },
          },
        },
      ],
    });
  }

  return {
    version: "2.1.0",
    $schema: SARIF_SCHEMA_URL,
    runs: [
      {
        tool: {
          driver: {
            name: "Strivon",
            version: options.toolVersion ?? "0.1.0",
            informationUri: "https://strivon.dev",
            rules: [...rules.values()],
          },
        },
        results,
      },
    ],
  };
}
