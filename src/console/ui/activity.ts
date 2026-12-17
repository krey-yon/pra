import type { ActivityEvent } from "./types.ts";

export type EventTone = "neutral" | "accent" | "success" | "warning" | "error";

const EVENTS: Record<string, { label: string; tone: EventTone; description: string }> = {
  queued: {
    label: "Review queued",
    tone: "neutral",
    description: "The review was added to the worker queue.",
  },
  claimed: {
    label: "Review started",
    tone: "accent",
    description: "A worker claimed this review for processing.",
  },
  prepared: {
    label: "Review prepared",
    tone: "accent",
    description: "Review output is ready for publication.",
  },
  publishing: {
    label: "Publishing review",
    tone: "accent",
    description: "The worker started publishing the review to GitHub.",
  },
  completed: {
    label: "Review completed",
    tone: "success",
    description: "The review was published successfully.",
  },
  failed: {
    label: "Review failed",
    tone: "error",
    description:
      "This review could not finish. Inspect the worker logs using the run ID for the underlying error.",
  },
  held: {
    label: "Review held",
    tone: "warning",
    description:
      "This review was placed on hold. Inspect the worker logs using the run ID for the reason.",
  },
  superseded: {
    label: "Newer review queued",
    tone: "neutral",
    description: "A newer request replaced this run.",
  },
  publication_uncertain: {
    label: "Publication unconfirmed",
    tone: "warning",
    description: "GitHub publication could not be confirmed. The worker will reconcile the result.",
  },
  approved: {
    label: "Run approved",
    tone: "success",
    description: "A maintainer approved this held fork run and returned it to the queue.",
  },
  declined: {
    label: "Run declined",
    tone: "warning",
    description: "A maintainer declined this held fork run.",
  },
  throttled: {
    label: "Run throttled",
    tone: "warning",
    description:
      "The run was deferred by a per-repository concurrency or hourly limit without consuming an attempt.",
  },
  replayed: {
    label: "Run replayed",
    tone: "accent",
    description: "An operator re-queued this failed or held run for a fresh execution.",
  },
  stage_completed: {
    label: "Stage completed",
    tone: "accent",
    description: "A pipeline stage finished with latency and usage metrics.",
  },
  agent_turn: {
    label: "Agent turn",
    tone: "accent",
    description: "The review agent completed one ReAct reasoning turn.",
  },
  repo_tool_call: {
    label: "Repository tool call",
    tone: "neutral",
    description: "The agent inspected repository code with a bounded read-only tool.",
  },
  verifier_decision: {
    label: "Verifier decision",
    tone: "warning",
    description: "The adversarial verification gate kept or dropped candidate findings.",
  },
  publication_not_sent: {
    label: "Publication not sent",
    tone: "warning",
    description:
      "The publication was not sent to GitHub. The prepared review remains available for retry.",
  },
};

export function eventPresentation(event: string) {
  return (
    EVENTS[event] ?? {
      label: event.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()),
      tone: "neutral" as EventTone,
      description: "A lifecycle event was recorded for this review run.",
    }
  );
}

export function filterActivity(
  events: readonly ActivityEvent[],
  query: string,
  repository: string,
  eventType: string,
) {
  const search = query.trim().toLowerCase();
  return events
    .filter(
      (event) =>
        (!repository || `${event.owner}/${event.repository}` === repository) &&
        (!eventType || event.event === eventType) &&
        (!search ||
          [
            event.owner,
            event.repository,
            `#${event.prNumber}`,
            event.runId,
            event.event,
            eventPresentation(event.event).label,
          ]
            .join(" ")
            .toLowerCase()
            .includes(search)),
    )
    .toSorted(
      (a, b) => (Date.parse(b.occurredAt ?? "") || 0) - (Date.parse(a.occurredAt ?? "") || 0),
    );
}
