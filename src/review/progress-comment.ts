export type ProgressComment = { id: string; body: string };

export function postProgressComment(body: string, id: string): ProgressComment {
  return { id, body };
}

export function transferProgressComment(
  existing: ProgressComment,
  replacementReviewId: string,
): ProgressComment {
  return { id: existing.id, body: `${existing.body} (continued in ${replacementReviewId})` };
}
