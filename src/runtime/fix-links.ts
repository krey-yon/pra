import type { Finding } from "../execution/contracts.ts";
import { redactSecrets } from "../log/redact.ts";

export type FixLinkContext = {
  owner: string;
  repository: string;
  prNumber: number;
  headBranch?: string | null;
  finding: Finding;
};

const MAX_URL_LENGTH = 1_480;
const MAX_TOGGLE_PROMPT_CHARS = 1_800;

function stripLargeCodeBlocks(text: string): string {
  return text
    .replace(/```suggestion[\s\S]*?```/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .trim();
}

/** Builds a concise, secret-redacted prompt suitable for the collapsible AI Fix toggle. */
export function buildAiFixPrompt(ctx: FixLinkContext): string {
  const cleanBody = redactSecrets(ctx.finding.body).trim().slice(0, MAX_TOGGLE_PROMPT_CHARS);
  return [
    `This is a review finding in ${ctx.owner}/${ctx.repository} (PR #${ctx.prNumber}).`,
    `Path: ${ctx.finding.path}`,
    `Line: ${ctx.finding.line}`,
    `Severity: ${ctx.finding.severity}`,
    "",
    "Finding:",
    cleanBody,
    "",
    "Verify whether the issue is valid in the surrounding code and fix it cleanly with a focused test if needed.",
  ].join("\n");
}

function buildCompactUrlPrompt(ctx: FixLinkContext, prefix?: string): string {
  const summaryOnly = redactSecrets(stripLargeCodeBlocks(ctx.finding.body))
    .replace(/\s+/g, " ")
    .trim();
  const baseLines = [
    ...(prefix ? [prefix] : []),
    `Fix review finding in ${ctx.owner}/${ctx.repository} PR #${ctx.prNumber} at ${ctx.finding.path}:${ctx.finding.line} (${ctx.finding.severity}):`,
  ].join(" ");
  const maxSummary = 680;
  const trimmedSummary =
    summaryOnly.length > maxSummary ? `${summaryOnly.slice(0, maxSummary - 3)}...` : summaryOnly;
  return `${baseLines} ${trimmedSummary}`;
}

function fitUrlWithPrompt(
  baseUrl: string,
  params: URLSearchParams,
  promptKey: string,
  prompt: string,
): string {
  params.set(promptKey, prompt);
  let url = `${baseUrl}?${params.toString()}`;
  if (url.length <= MAX_URL_LENGTH) return url;

  let lo = 40;
  let hi = prompt.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    params.set(promptKey, `${prompt.slice(0, mid)}...`);
    if (`${baseUrl}?${params.toString()}`.length <= MAX_URL_LENGTH) lo = mid;
    else hi = mid - 1;
  }
  params.set(promptKey, `${prompt.slice(0, lo)}...`);
  url = `${baseUrl}?${params.toString()}`;
  return url;
}

/** Builds a self-hoster-independent Claude Code web deep link (< 1,500 chars). */
export function buildClaudeFixUrl(ctx: FixLinkContext): string {
  const params = new URLSearchParams();
  params.set("repositories", `${ctx.owner}/${ctx.repository}`);
  if (ctx.headBranch?.trim()) params.set("branch", ctx.headBranch.trim());
  const prompt = buildCompactUrlPrompt(ctx);
  return fitUrlWithPrompt("https://claude.ai/code", params, "prompt", prompt);
}

/** Builds a self-hoster-independent OpenAI Codex web deep link (< 1,500 chars). */
export function buildCodexFixUrl(ctx: FixLinkContext): string {
  const params = new URLSearchParams();
  const branchHint = ctx.headBranch?.trim()
    ? `Work on branch "${ctx.headBranch.trim()}" without opening a new PR.`
    : undefined;
  const prompt = buildCompactUrlPrompt(ctx, branchHint);
  return fitUrlWithPrompt("https://chatgpt.com/codex", params, "prompt", prompt);
}

/** Formats the collapsible `<details>` block containing the copy-ready AI prompt. */
export function formatPromptToggleBlock(ctx: FixLinkContext): string {
  const prompt = buildAiFixPrompt(ctx);
  return [
    "<details>",
    "<summary>Prompt To Fix With AI</summary>",
    "",
    "`````markdown",
    prompt,
    "`````",
    "",
    "</details>",
  ].join("\n");
}
