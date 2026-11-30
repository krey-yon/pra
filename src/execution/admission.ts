import type { Config } from "../config/config.ts";
import type { Command, RunInput } from "./contracts.ts";

type ObjectRecord = Record<string, unknown>;
function record(value: unknown): ObjectRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as ObjectRecord)
    : null;
}
function text(value: unknown, limit = 200): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= limit ? value : null;
}
function positive(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

/** Admission never grants trust; worker re-fetches PR and effective actor permissions. */
export function planRuns(sourceHost: string, value: unknown, policy: Config): RunInput[] {
  const dispatch = record(value),
    p = record(dispatch?.payload);
  if (!dispatch || !p || !positive(p.installationId)) return [];
  const owner = text(p.repositoryOwner),
    repository = text(p.repositoryName);
  if (
    !owner ||
    !repository ||
    !/^[a-zA-Z0-9_.-]+$/.test(owner) ||
    !/^[a-zA-Z0-9_.-]+$/.test(repository)
  )
    return [];
  const common = { sourceHost, installationId: p.installationId, owner, repository };
  if (dispatch.kind === "pull_request") {
    if (!positive(p.pullRequestNumber) || p.pullRequestState !== "open") return [];
    if (!["opened", "reopened", "synchronize"].includes(String(p.action))) return [];
    const head = text(p.headSha);
    if (!head) return [];
    const commands: Command[] = [];
    if (
      policy.featureReview !== "manual" &&
      (p.action !== "synchronize" || policy.featureReviewCadence === "every_push")
    )
      commands.push("review");
    if (policy.featureDescribe === "auto" && p.action !== "synchronize") commands.push("describe");
    return commands.map((command) => ({
      ...common,
      prNumber: p.pullRequestNumber as number,
      command,
      requestedHead: head,
      actor: null,
      question: null,
      dedupeKey: `auto:${command}:${head}`,
    }));
  }
  if (
    dispatch.kind !== "issue_comment" ||
    p.action !== "created" ||
    p.isPullRequest !== true ||
    !positive(p.issueNumber) ||
    !positive(p.commentId)
  )
    return [];
  const actor = text(p.commentUserLogin),
    sender = text(p.senderLogin),
    body = text(p.commentBody, 8_192);
  if (!actor || actor.endsWith("[bot]") || actor !== sender || !body) return [];
  const match = /^\/(review|describe|ask)(?:\s+([\s\S]*))?$/.exec(body.trim());
  if (!match) return [];
  const command = match[1] as Command;
  if (command === "describe" && policy.featureDescribe === "off") return [];
  if (command === "ask" && (policy.featureAsk === "off" || !match[2]?.trim())) return [];
  return [
    {
      ...common,
      prNumber: p.issueNumber,
      command,
      requestedHead: null,
      actor,
      question: command === "ask" ? match[2].trim() : null,
      dedupeKey: `comment:${p.commentId}:${command}`,
    },
  ];
}
