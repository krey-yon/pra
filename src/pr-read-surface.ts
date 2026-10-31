export type PullRequestSnapshot = {
  number: number;
  title: string;
  state: string;
  headSha: string;
  baseRef: string;
};

export type PullRequestReader = {
  getPullRequest: (input: { owner: string; repo: string; pull_number: number }) => Promise<{
    data: {
      number: number;
      title: string;
      state: string;
      head: { sha: string };
      base: { ref: string };
    };
  }>;
};

export function createPrReadSurface(reader: PullRequestReader): {
  getPullRequest: (owner: string, repo: string, pullNumber: number) => Promise<PullRequestSnapshot>;
} {
  return {
    getPullRequest: async (owner, repo, pullNumber) => {
      const response = await reader.getPullRequest({
        owner,
        repo,
        pull_number: pullNumber,
      });
      const data = response.data;
      return {
        number: data.number,
        title: data.title,
        state: data.state,
        headSha: data.head.sha,
        baseRef: data.base.ref,
      };
    },
  };
}
