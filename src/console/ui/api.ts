import type { ProviderChoice } from "./types.ts";

let currentCsrfToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setApiAuthContext(
  csrfToken: string | null,
  onUnauthorized: () => void,
): void {
  currentCsrfToken = csrfToken;
  onUnauthorizedHandler = onUnauthorized;
}

export async function apiFetch<T>(
  path: string,
  options: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET" && currentCsrfToken) headers["x-csrf-token"] = currentCsrfToken;

  const response = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(35_000),
    body: options.body !== undefined && method !== "GET" ? JSON.stringify(options.body) : undefined,
  });

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("The instance returned an unexpected response. Please try again.");
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      !["/api/login", "/api/register", "/api/bootstrap/claim"].includes(path)
    ) {
      onUnauthorizedHandler?.();
    }
    const payload = data as { error?: { message?: string }; message?: string };
    throw new Error(
      payload?.error?.message ||
        payload?.message ||
        `Request failed (${response.status}). Please try again.`,
    );
  }

  return data as T;
}

export function fmtNumber(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat().format(value)
    : "—";
}

export function fmtCompactTokens(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
}

export function fmtDurationSeconds(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m ${rem}s`;
}

export function fmtPercent(ratio: number | null | undefined): string {
  return typeof ratio === "number" && Number.isFinite(ratio)
    ? `${(ratio * 100).toFixed(1)}%`
    : "—";
}

export function safeGithubUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname === "github.com" ? parsed.href : "";
  } catch {
    return "";
  }
}

export function badgeVariantForStatus(
  status: string,
): "success" | "error" | "warning" | "neutral" {
  if (["completed", "ready", "enabled", "active"].includes(status)) return "success";
  if (["failed", "high"].includes(status)) return "error";
  if (["held", "reconciling", "medium", "running", "publishing", "queued", "prepared"].includes(status))
    return "warning";
  return "neutral";
}

const FALLBACK_PROVIDER_NAMES: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google Gemini",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
  groq: "Groq",
  xai: "xAI",
  custom: "Custom endpoint",
};

export function providerDisplayName(
  id: string,
  providers: readonly ProviderChoice[] = [],
): string {
  return providers.find((p) => p.id === id)?.name || FALLBACK_PROVIDER_NAMES[id] || id;
}

export async function copyToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  throw new Error("Clipboard is unavailable");
}
