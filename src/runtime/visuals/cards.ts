import { escapeXml, type BadgeTheme } from "./badges.ts";

export type VerdictCardParams = {
  score: number;
  grade: string;
  verdictLabel: string;
  filesCount: number;
  additions: number;
  deletions: number;
  findingsCount: number;
  riskTags: readonly string[];
};

const VALID_GRADES = new Set(["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "D", "F"]);

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function accentForGrade(grade: string): { fill: string; softLight: string; softDark: string } {
  if (grade.startsWith("A")) return { fill: "#10b981", softLight: "#ecfdf5", softDark: "#064e3b" };
  if (grade.startsWith("B")) return { fill: "#3b82f6", softLight: "#eff6ff", softDark: "#1e3a8a" };
  if (grade.startsWith("C")) return { fill: "#f59e0b", softLight: "#fffbeb", softDark: "#78350f" };
  return { fill: "#ef4444", softLight: "#fef2f2", softDark: "#7f1d1d" };
}

/**
 * Renders a crisp, script-free SVG Merge Signal verdict card suitable for GitHub Camo
 * proxy caching, supporting both light and dark themes.
 */
export function renderVerdictCardSvg(
  params: VerdictCardParams,
  theme: BadgeTheme = "light",
): string {
  const score = clampInt(params.score, 0, 100);
  const grade = VALID_GRADES.has(params.grade) ? params.grade : "B";
  const verdictLabel = (params.verdictLabel || "Review Complete").slice(0, 32);
  const files = clampInt(params.filesCount, 0, 9999);
  const additions = clampInt(params.additions, 0, 999_999);
  const deletions = clampInt(params.deletions, 0, 999_999);
  const findings = clampInt(params.findingsCount, 0, 999);
  const tags = params.riskTags
    .map((t) => t.replace(/[^a-zA-Z0-9/_-]/g, "").slice(0, 22))
    .filter(Boolean)
    .slice(0, 3);

  const isDark = theme === "dark";
  const bg = isDark ? "#0d1117" : "#ffffff";
  const border = isDark ? "#30363d" : "#e4e4e7";
  const titleFg = isDark ? "#f0f6fc" : "#18181b";
  const mutedFg = isDark ? "#8b949e" : "#52525b";
  const trackBg = isDark ? "#21262d" : "#f4f4f5";
  const pillBg = isDark ? "#161b22" : "#f4f4f5";
  const pillBorder = isDark ? "#30363d" : "#e4e4e7";

  const accent = accentForGrade(grade);
  const gradeBg = isDark ? accent.softDark : accent.softLight;
  const barWidth = 210;
  const fillWidth = Math.max(6, Math.round((score / 100) * barWidth));

  let tagX = 104;
  const tagMarkup = tags
    .map((tag) => {
      const w = Math.max(48, Math.round(tag.length * 6.5) + 18);
      const svg = [
        `<rect x="${tagX}" y="78" width="${w}" height="20" rx="5" fill="${pillBg}" stroke="${pillBorder}" stroke-width="1"/>`,
        `<text x="${tagX + 9}" y="91.5" fill="${mutedFg}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="11" font-weight="500">${escapeXml(tag)}</text>`,
      ].join("");
      tagX += w + 8;
      return svg;
    })
    .join("");

  const statsText = `${files} files  ·  +${additions} / -${deletions}  ·  ${findings} finding${findings === 1 ? "" : "s"}`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="114" viewBox="0 0 680 114" role="img" aria-label="Strivon Merge Signal ${escapeXml(grade)} ${score}/100">`,
    `<rect x="0.5" y="0.5" width="679" height="113" rx="10" fill="${bg}" stroke="${border}" stroke-width="1"/>`,
    `<rect x="18" y="18" width="68" height="78" rx="8" fill="${gradeBg}" stroke="${accent.fill}" stroke-width="1.2"/>`,
    `<text x="52" y="54" text-anchor="middle" fill="${accent.fill}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="26" font-weight="700">${escapeXml(grade)}</text>`,
    `<text x="52" y="78" text-anchor="middle" fill="${mutedFg}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="600">${score}/100</text>`,
    `<text x="104" y="34" fill="${titleFg}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="15" font-weight="700">${escapeXml(verdictLabel)}</text>`,
    `<text x="104" y="56" fill="${mutedFg}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="12">${escapeXml(statsText)}</text>`,
    `<rect x="446" y="24" width="${barWidth}" height="10" rx="5" fill="${trackBg}"/>`,
    `<rect x="446" y="24" width="${fillWidth}" height="10" rx="5" fill="${accent.fill}"/>`,
    `<text x="656" y="52" text-anchor="end" fill="${mutedFg}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11">Merge Signal</text>`,
    tagMarkup,
    `</svg>`,
  ].join("");
}

/** Builds a dark/light `<picture>` tag referencing the self-hosted Strivon verdict SVG endpoint. */
export function buildVerdictCardPictureHtml(
  publicBaseUrl: string,
  params: VerdictCardParams,
): string {
  const base = publicBaseUrl.replace(/\/+$/, "");
  const query = new URLSearchParams({
    score: String(clampInt(params.score, 0, 100)),
    grade: VALID_GRADES.has(params.grade) ? params.grade : "B",
    verdict: params.verdictLabel.slice(0, 32),
    files: String(clampInt(params.filesCount, 0, 9999)),
    add: String(clampInt(params.additions, 0, 999_999)),
    del: String(clampInt(params.deletions, 0, 999_999)),
    findings: String(clampInt(params.findingsCount, 0, 999)),
    tags: params.riskTags.slice(0, 3).join(","),
  });
  const lightUrl = `${base}/visuals/verdict.svg?${query.toString()}&theme=light`;
  const darkUrl = `${base}/visuals/verdict.svg?${query.toString()}&theme=dark`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${escapeXml(darkUrl)}" /><source media="(prefers-color-scheme: light)" srcset="${escapeXml(lightUrl)}" /><img alt="Merge Signal Grade ${escapeXml(params.grade)} (${params.score}/100)" src="${escapeXml(lightUrl)}" /></picture>`;
}
