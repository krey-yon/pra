export type DiscussionComment = {
  author: string;
  body: string;
};

export function discussionContext(comments: readonly DiscussionComment[]): string {
  return comments.map((comment) => `${comment.author}: ${comment.body}`).join("\n");
}
