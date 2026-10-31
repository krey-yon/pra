export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

export type PrMutationClient = {
  createReview: (input: {
    owner: string;
    repo: string;
    pull_number: number;
    body: string;
    event: ReviewEvent;
  }) => Promise<{ data: { id: number } }>;
  createIssueComment: (input: {
    owner: string;
    repo: string;
    issue_number: number;
    body: string;
  }) => Promise<{ data: { id: number } }>;
};

export function createPrMutationSurface(client: PrMutationClient): {
  createReview: (input: {
    owner: string;
    repo: string;
    pullNumber: number;
    body: string;
    event: ReviewEvent;
  }) => Promise<{ id: number }>;
  createIssueComment: (input: {
    owner: string;
    repo: string;
    issueNumber: number;
    body: string;
  }) => Promise<{ id: number }>;
} {
  return {
    createReview: async (input) => {
      const response = await client.createReview({
        owner: input.owner,
        repo: input.repo,
        pull_number: input.pullNumber,
        body: input.body,
        event: input.event,
      });
      return { id: response.data.id };
    },
    createIssueComment: async (input) => {
      const response = await client.createIssueComment({
        owner: input.owner,
        repo: input.repo,
        issue_number: input.issueNumber,
        body: input.body,
      });
      return { id: response.data.id };
    },
  };
}
