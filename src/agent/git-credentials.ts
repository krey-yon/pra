import { AppError } from "../errors/app-error.ts";

export type GitClonePlan = {
  args: string[];
  env: { GIT_ASKPASS: string; PRA_GIT_TOKEN: string };
};

export function planGitClone(url: string, destination: string, token: string): GitClonePlan {
  if (token.length === 0 || url.includes(token) || url.includes("@")) {
    throw new AppError("token_in_url", "token in url");
  }
  return {
    args: ["clone", url, destination],
    env: { GIT_ASKPASS: "pra-git-askpass", PRA_GIT_TOKEN: token },
  };
}
