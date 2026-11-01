export type CheckRunStep = { name: "review"; status: "queued" | "in_progress" | "completed" };
export function recordReviewCheckStep(status: CheckRunStep["status"]): CheckRunStep { return { name: "review", status }; }
