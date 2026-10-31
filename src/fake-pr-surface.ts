import type { PrMutationClient, ReviewEvent } from "./pr-mutation-surface.ts";
import type { PullRequestReader, PullRequestSnapshot } from "./pr-read-surface.ts";

export function createFakePrSurface(snapshot: PullRequestSnapshot): {
  reader: PullRequestReader;
  mutations: PrMutationClient;
  reviews: { owner: string; repo: string; pullNumber: number; body: string; event: ReviewEvent }[];
  issueComments: { owner: string; repo: string; issueNumber: number; body: string }[];
} {
  const reviews: {
    owner: string;
    repo: string;
    pullNumber: number;
    body: string;
    event: ReviewEvent;
  }[] = [];
  const issueComments: { owner: string; repo: string; issueNumber: number; body: string }[] = [];

  return {
    reader: {
      getPullRequest: () =>
        Promise.resolve({
          data: {
            number: snapshot.number,
            title: snapshot.title,
            state: snapshot.state,
            head: { sha: snapshot.headSha },
            base: { ref: snapshot.baseRef },
          },
        }),
    },
    mutations: {
      createReview: (input) => {
        reviews.push({
          owner: input.owner,
          repo: input.repo,
          pullNumber: input.pull_number,
          body: input.body,
          event: input.event,
        });
        return Promise.resolve({ data: { id: reviews.length } });
      },
      createIssueComment: (input) => {
        issueComments.push({
          owner: input.owner,
          repo: input.repo,
          issueNumber: input.issue_number,
          body: input.body,
        });
        return Promise.resolve({ data: { id: issueComments.length } });
      },
    },
    reviews,
    issueComments,
  };
}
