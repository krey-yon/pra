import { describe, expect, it } from "vitest";
import { eventPresentation, filterActivity } from "./activity.ts";
import type { ActivityEvent } from "./types.ts";

const events: ActivityEvent[] = [
  {
    id: "a",
    runId: "run-alpha",
    event: "completed",
    occurredAt: "2026-12-03T09:00:00Z",
    owner: "team",
    repository: "api",
    prNumber: 42,
  },
  {
    id: "b",
    runId: "run-beta",
    event: "publication_uncertain",
    occurredAt: "2026-12-04T09:00:00Z",
    owner: "team",
    repository: "web",
    prNumber: 17,
  },
  {
    id: "c",
    runId: "run-alpha",
    event: "queued",
    occurredAt: null,
    owner: "team",
    repository: "api",
    prNumber: 42,
  },
];

describe("activity log browsing", () => {
  it("combines repository, event and human-readable keyword filters", () => {
    expect(
      filterActivity(events, " UNCONFIRMED ", "team/web", "publication_uncertain").map(
        (event) => event.id,
      ),
    ).toEqual(["b"]);
    expect(filterActivity(events, "#42", "team/api", "completed").map((event) => event.id)).toEqual(
      ["a"],
    );
    expect(filterActivity(events, "#42", "team/web", "")).toEqual([]);
  });
  it("finds all events for an exact run ID and sorts newest first without mutating input", () => {
    expect(filterActivity(events, "run-alpha", "", "").map((event) => event.id)).toEqual([
      "a",
      "c",
    ]);
    expect(filterActivity(events, "", "", "").map((event) => event.id)).toEqual(["b", "a", "c"]);
    expect(events.map((event) => event.id)).toEqual(["a", "b", "c"]);
  });
  it("presents unknown future events without marking them as successful", () => {
    expect(eventPresentation("new_worker_event")).toMatchObject({
      label: "New worker event",
      tone: "neutral",
    });
    expect(eventPresentation("publication_uncertain").tone).toBe("warning");
    expect(eventPresentation("failed").tone).toBe("error");
  });
});
