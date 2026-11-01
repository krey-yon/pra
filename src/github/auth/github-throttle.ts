import { throttling } from "@octokit/plugin-throttling";
import { Octokit } from "@octokit/rest";

export function retryPrimaryLimit(retryCount: number): boolean {
  return retryCount === 0 || retryCount === 1 || retryCount === 2;
}

export function retrySecondaryLimit(retryCount: number): boolean {
  return retryCount === 0 || retryCount === 1 || retryCount === 2;
}

export function createThrottledOctokit(token: string): Octokit {
  const ThrottledOctokit = Octokit.plugin(throttling);
  return new ThrottledOctokit({
    auth: token,
    throttle: {
      onRateLimit: (_retryAfter, _options, _octokit, retryCount) => retryPrimaryLimit(retryCount),
      onSecondaryRateLimit: (_retryAfter, _options, _octokit, retryCount) =>
        retrySecondaryLimit(retryCount),
    },
  });
}
