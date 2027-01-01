import type { Config } from "../config/config.ts";
import type { Command, ReviewThreadUpdate, RunInput } from "./contracts.ts";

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
function isBotAuthor(authorLogin: unknown, authorType: unknown): boolean {
  return (
    authorType === "Bot" ||
    (typeof authorLogin === "string" && authorLogin.toLowerCase().endsWith("[bot]"))
  );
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
    if (!["opened", "reopened", "synchronize", "ready_for_review"].includes(String(p.action)))
      return [];
    if (p.isDraft === true || isBotAuthor(p.authorLogin, p.authorType)) return [];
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

  if (dispatch.kind === "issue_comment") {
    if (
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

    const match =
      /^\/(review|improve|describe|diagram|ask|remember|forget|dismiss|cancel|checks)(?:\s+([\s\S]*))?$/.exec(
        body.trim(),
      );
    if (!match) return [];
    const rawCommand = match[1]!;
    const arg = match[2]?.trim() ?? "";

    const parsed = mapSlashCommand(rawCommand, arg, policy);
    if (!parsed) return [];

    return [
      {
        ...common,
        prNumber: p.issueNumber,
        command: parsed.command,
        requestedHead: null,
        actor,
        question: parsed.question,
        dedupeKey: `comment:${p.commentId}:${parsed.dedupeSuffix}`,
        ...(parsed.reviewMode ? { reviewMode: parsed.reviewMode } : {}),
      },
    ];
  }

  if (dispatch.kind === "pull_request_review_comment") {
    if (
      p.action !== "created" ||
      !positive(p.pullRequestNumber) ||
      !positive(p.commentId) ||
      policy.featureAsk === "off"
    )
      return [];
    const actor = text(p.commentUserLogin),
      sender = text(p.senderLogin),
      commentPath = text(p.commentPath, 1000),
      body = text(p.commentBody, 8_192);
    if (!actor || actor.endsWith("[bot]") || actor !== sender || !commentPath || !body) return [];

    const trimmed = body.trim();
    const slash =
      /^\/(review|improve|describe|diagram|ask|remember|forget|dismiss|cancel|checks)(?:\s+([\s\S]*))?$/.exec(
        trimmed,
      );
    const inReplyToId = positive(p.inReplyToId) ? p.inReplyToId : null;
    const commentLine = positive(p.commentLine) ? p.commentLine : null;

    if (slash) {
      const rawCommand = slash[1]!;
      const arg = slash[2]?.trim() ?? "";
      const parsed = mapSlashCommand(rawCommand, arg, policy);
      if (!parsed) return [];
      return [
        {
          ...common,
          prNumber: p.pullRequestNumber,
          command: parsed.command,
          requestedHead: null,
          actor,
          question: parsed.question,
          dedupeKey: `review_comment:${p.commentId}:${parsed.dedupeSuffix}`,
          replyToCommentId: parsed.command === "ask" ? (inReplyToId ?? p.commentId) : null,
          commentPath,
          commentLine,
          ...(parsed.reviewMode ? { reviewMode: parsed.reviewMode } : {}),
        },
      ];
    }

    // Conversational in-thread reply (validated in worker against bot thread authorship).
    if (!inReplyToId || !trimmed) return [];
    return [
      {
        ...common,
        prNumber: p.pullRequestNumber,
        command: "ask",
        requestedHead: null,
        actor,
        question: trimmed,
        dedupeKey: `review_comment:${p.commentId}:reply`,
        replyToCommentId: inReplyToId,
        commentPath,
        commentLine,
      },
    ];
  }

  if (dispatch.kind === "workflow_run") {
    if (p.action !== "completed") return [];
    const conclusion = text(p.workflowRunConclusion);
    if (!["failure", "timed_out", "action_required"].includes(String(conclusion))) return [];
    const workflowRunId = p.workflowRunId;
    const head = text(p.headSha);
    const workflowName = text(p.workflowRunName, 200);
    if (!positive(workflowRunId) || !head || !workflowName) return [];
    const prNumbers = Array.isArray(p.pullRequestNumbers)
      ? p.pullRequestNumbers.filter(positive).slice(0, 3)
      : [];
    return prNumbers.map((prNumber) => ({
      ...common,
      prNumber,
      command: "checks" as const,
      requestedHead: head,
      actor: null,
      question: `CI workflow failure: ${workflowName}`,
      dedupeKey: `auto:checks:${workflowRunId}:${prNumber}`,
    }));
  }

  if (dispatch.kind === "signed_trigger") {
    const prNumber = p.prNumber;
    const headSha = text(p.headSha);
    const action = text(p.action);
    const nonce = text(p.nonce);
    if (!positive(prNumber) || !headSha || !action || !nonce) return [];
    if (action === "diagram") {
      return [
        {
          ...common,
          prNumber,
          command: "diagram",
          requestedHead: headSha,
          actor: null,
          question: null,
          dedupeKey: `trigger:${nonce}:diagram`,
        },
      ];
    }
    if (action === "describe") {
      if (policy.featureDescribe === "off") return [];
      return [
        {
          ...common,
          prNumber,
          command: "describe",
          requestedHead: headSha,
          actor: null,
          question: null,
          dedupeKey: `trigger:${nonce}:describe`,
        },
      ];
    }
    if (action === "improve" || action === "review") {
      return [
        {
          ...common,
          prNumber,
          command: "review",
          requestedHead: headSha,
          actor: null,
          question: null,
          reviewMode: action === "improve" ? "improve" : "full",
          dedupeKey: `trigger:${nonce}:${action}`,
        },
      ];
    }
    return [];
  }

  return [];
}

/** Extracts normalized review-thread webhook state changes for memory synchronization. */
export function extractReviewThreadUpdate(
  sourceHost: string,
  value: unknown,
): ReviewThreadUpdate | null {
  const dispatch = record(value);
  if (!dispatch || dispatch.kind !== "pull_request_review_thread") return null;
  const p = record(dispatch.payload);
  if (!p || !positive(p.installationId) || !positive(p.pullRequestNumber)) return null;
  const owner = text(p.repositoryOwner),
    repository = text(p.repositoryName),
    action = text(p.action),
    actorLogin = text(p.actorLogin),
    threadNodeId = text(p.threadId, 300);
  if (!owner || !repository || !action || !actorLogin || !threadNodeId) return null;
  return {
    action,
    sourceHost,
    installationId: p.installationId,
    owner,
    repository,
    prNumber: p.pullRequestNumber,
    threadNodeId,
    commentId: positive(p.commentId) ? String(p.commentId) : null,
    actorLogin,
    isBotActor:
      actorLogin.endsWith("[bot]") ||
      (typeof p.commentAuthorLogin === "string" && actorLogin === p.commentAuthorLogin),
  };
}

function mapSlashCommand(
  rawCommand: string,
  arg: string,
  policy: Config,
): {
  command: Command;
  question: string | null;
  reviewMode?: RunInput["reviewMode"];
  dedupeSuffix: string;
} | null {
  if (rawCommand === "describe" && policy.featureDescribe === "off") return null;
  if (
    (rawCommand === "ask" ||
      rawCommand === "remember" ||
      rawCommand === "forget" ||
      rawCommand === "dismiss") &&
    (policy.featureAsk === "off" || !arg)
  ) {
    return null;
  }
  if (rawCommand === "checks") {
    return {
      command: "checks",
      question: arg || null,
      dedupeSuffix: "checks",
    };
  }
  if (rawCommand === "cancel") {
    return {
      command: "ask",
      question: "/cancel",
      reviewMode: "cancel",
      dedupeSuffix: "cancel",
    };
  }
  if (rawCommand === "improve") {
    return {
      command: "review",
      question: null,
      reviewMode: "improve",
      dedupeSuffix: "review",
    };
  }
  if (rawCommand === "review") {
    const isFull = /^full\b/i.test(arg);
    return {
      command: "review",
      question: null,
      reviewMode: isFull ? "full" : undefined,
      dedupeSuffix: "review",
    };
  }
  if (rawCommand === "remember" || rawCommand === "forget") {
    return {
      command: "ask",
      question: `/${rawCommand} ${arg}`,
      dedupeSuffix: "ask",
    };
  }
  if (rawCommand === "dismiss") {
    return {
      command: "ask",
      question: `/dismiss ${arg}`,
      dedupeSuffix: "dismiss",
    };
  }
  if (rawCommand === "ask") {
    return {
      command: "ask",
      question: arg,
      dedupeSuffix: "ask",
    };
  }
  if (rawCommand === "diagram") {
    return {
      command: "diagram",
      question: arg || null,
      dedupeSuffix: "diagram",
    };
  }
  return {
    command: "describe",
    question: null,
    dedupeSuffix: "describe",
  };
}
