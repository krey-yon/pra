import { isIP } from "node:net";

export type BadgeTheme = "light" | "dark";

export type BadgeSpec = {
  label: string;
  bgLight: string;
  fgLight: string;
  borderLight: string;
  bgDark: string;
  fgDark: string;
  borderDark: string;
  accentDot?: string;
};

const BADGE_SPECS: Record<string, BadgeSpec> = {
  p0: {
    label: "P0",
    bgLight: "#fef2f2",
    fgLight: "#b91c1c",
    borderLight: "#fecaca",
    bgDark: "#450a0a",
    fgDark: "#fca5a5",
    borderDark: "#991b1b",
    accentDot: "#ef4444",
  },
  p1: {
    label: "P1",
    bgLight: "#fff7ed",
    fgLight: "#c2410c",
    borderLight: "#fed7aa",
    bgDark: "#431407",
    fgDark: "#fdba74",
    borderDark: "#9a3412",
    accentDot: "#f97316",
  },
  p2: {
    label: "P2",
    bgLight: "#fefce8",
    fgLight: "#a16207",
    borderLight: "#fef08a",
    bgDark: "#422006",
    fgDark: "#fde047",
    borderDark: "#854d0e",
    accentDot: "#eab308",
  },
  security: {
    label: "Security",
    bgLight: "#f5f3ff",
    fgLight: "#6d28d9",
    borderLight: "#ddd6fe",
    bgDark: "#2e1065",
    fgDark: "#c4b5fd",
    borderDark: "#5b21b6",
  },
  concurrency: {
    label: "Concurrency",
    bgLight: "#eff6ff",
    fgLight: "#1d4ed8",
    borderLight: "#bfdbfe",
    bgDark: "#172554",
    fgDark: "#93c5fd",
    borderDark: "#1e40af",
  },
  reliability: {
    label: "Reliability",
    bgLight: "#f4f4f5",
    fgLight: "#27272a",
    borderLight: "#e4e4e7",
    bgDark: "#27272a",
    fgDark: "#e4e4e7",
    borderDark: "#3f3f46",
  },
  contract: {
    label: "Contract",
    bgLight: "#ecfeff",
    fgLight: "#0e7490",
    borderLight: "#a5f3fc",
    bgDark: "#083344",
    fgDark: "#67e8f9",
    borderDark: "#155e75",
  },
  "re-review": {
    label: "Re-review",
    bgLight: "#fafafa",
    fgLight: "#18181b",
    borderLight: "#d4d4d8",
    bgDark: "#18181b",
    fgDark: "#fafafa",
    borderDark: "#3f3f46",
    accentDot: "#d5683e",
  },
  improve: {
    label: "Improve",
    bgLight: "#fafafa",
    fgLight: "#18181b",
    borderLight: "#d4d4d8",
    bgDark: "#18181b",
    fgDark: "#fafafa",
    borderDark: "#3f3f46",
    accentDot: "#f59e0b",
  },
  describe: {
    label: "Describe",
    bgLight: "#fafafa",
    fgLight: "#18181b",
    borderLight: "#d4d4d8",
    bgDark: "#18181b",
    fgDark: "#fafafa",
    borderDark: "#3f3f46",
    accentDot: "#3b82f6",
  },
  diagram: {
    label: "Diagram",
    bgLight: "#fff7ed",
    fgLight: "#9a3412",
    borderLight: "#fdba74",
    bgDark: "#27140b",
    fgDark: "#fdba74",
    borderDark: "#d5683e",
    accentDot: "#d5683e",
  },
  "fix-claude": {
    label: "Fix in Claude",
    bgLight: "#18181b",
    fgLight: "#fafafa",
    borderLight: "#27272a",
    bgDark: "#d97757",
    fgDark: "#ffffff",
    borderDark: "#ea8c6e",
    accentDot: "#d97757",
  },
  "fix-codex": {
    label: "Fix in Codex",
    bgLight: "#18181b",
    fgLight: "#fafafa",
    borderLight: "#27272a",
    bgDark: "#10a37f",
    fgDark: "#ffffff",
    borderDark: "#34d399",
    accentDot: "#10a37f",
  },
};

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Checks whether a configured public base URL is reachable by GitHub's Camo image proxy. */
export function isPublicCamoReachableUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      isIP(host) !== 0
    ) {
      return false;
    }
    return host.includes(".");
  } catch {
    return false;
  }
}

export function listBadgeSlugs(): string[] {
  return Object.keys(BADGE_SPECS);
}

/** Renders a static, script-free SVG pill badge for a known Strivon slug and theme. */
export function renderBadgeSvg(slug: string, theme: BadgeTheme = "light"): string | null {
  if (!Object.hasOwn(BADGE_SPECS, slug)) return null;
  const spec = BADGE_SPECS[slug]!;
  const bg = theme === "dark" ? spec.bgDark : spec.bgLight;
  const fg = theme === "dark" ? spec.fgDark : spec.fgLight;
  const border = theme === "dark" ? spec.borderDark : spec.borderLight;
  const hasDot = Boolean(spec.accentDot);
  const textWidth = Math.ceil(spec.label.length * 6.8);
  const padLeft = hasDot ? 20 : 10;
  const padRight = 10;
  const width = padLeft + textWidth + padRight;
  const height = 22;
  const textX = padLeft;

  const dotEl = hasDot
    ? `<circle cx="11" cy="11" r="3" fill="${escapeXml(spec.accentDot!)}" />`
    : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(spec.label)}">`,
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6" fill="${escapeXml(bg)}" stroke="${escapeXml(border)}" stroke-width="1"/>`,
    dotEl,
    `<text x="${textX}" y="14.8" fill="${escapeXml(fg)}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="11.5" font-weight="600">${escapeXml(spec.label)}</text>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join("");
}

/** Emits a GitHub-safe dark/light `<picture>` tag pointing at Strivon's hosted badge SVGs. */
export function renderBadgePictureHtml(
  publicBaseUrl: string,
  slug: string,
  alt: string,
  alignTop = false,
): string {
  const base = publicBaseUrl.replace(/\/+$/, "");
  const lightUrl = `${base}/assets/badges/${encodeURIComponent(slug)}.svg?theme=light`;
  const darkUrl = `${base}/assets/badges/${encodeURIComponent(slug)}.svg?theme=dark`;
  const alignAttr = alignTop ? ' align="top"' : "";
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${escapeXml(darkUrl)}" /><source media="(prefers-color-scheme: light)" srcset="${escapeXml(lightUrl)}" /><img alt="${escapeXml(alt)}" src="${escapeXml(lightUrl)}"${alignAttr} /></picture>`;
}
