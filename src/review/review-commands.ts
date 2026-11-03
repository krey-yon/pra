export type ReviewCommand = "review" | "review_force" | "cancel";
export type QueuedReview = { id: string; status: "queued" | "running" | "cancelled" | "replaced" };

export function applyReviewCommand(
  command: ReviewCommand,
  current: QueuedReview | null,
  nextId: string,
): QueuedReview {
  if (command === "cancel") {
    if (current === null) {
      return { id: nextId, status: "cancelled" };
    }
    return { ...current, status: "cancelled" };
  }
  if (command === "review_force" && current !== null && current.status === "queued") {
    return { id: nextId, status: "replaced" };
  }
  return { id: nextId, status: "queued" };
}
