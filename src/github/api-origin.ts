import { isIP } from "node:net";
import { AppError } from "../errors/app-error.ts";

export const DEFAULT_GITHUB_API_ORIGIN = "https://api.github.com";

function isMetadataHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "metadata.google.internal") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host)?.[1] ?? host;
  if (isIP(mapped) === 4) {
    const [a, b] = mapped.split(".").map(Number);
    return a === 169 && b === 254;
  }
  return mapped === "fe80::1" || mapped.startsWith("fe80:") || mapped === "::";
}

/**
 * Resolves the GitHub REST API origin for github.com or GitHub Enterprise Server.
 * Reads `GITHUB_API_URL` or `STRIVON_GITHUB_API_URL` and defaults to `https://api.github.com`.
 */
export function resolveGithubApiOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.GITHUB_API_URL ?? env.STRIVON_GITHUB_API_URL ?? "").trim();
  if (!raw) return DEFAULT_GITHUB_API_ORIGIN;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError("invalid_github_api_url", "Enter a valid HTTPS GitHub API URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new AppError(
      "invalid_github_api_url",
      "GitHub API URL must use HTTPS without embedded credentials, query parameters, or fragments.",
    );
  }
  if (isMetadataHost(parsed.hostname)) {
    throw new AppError("invalid_github_api_url", "Cloud metadata GitHub API URLs are blocked.");
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}
