import { AppError } from "../../errors/app-error.ts";

export type ComparedCommit = { sha: string; message: string };

export type CommitComparison = {
  aheadBy: number;
  behindBy: number;
  commits: ComparedCommit[];
};

export function readCommitComparison(body: {
  ahead_by: number;
  behind_by: number;
  commits: readonly { sha: string; commit: { message: string } }[];
}): CommitComparison {
  if (!isNonNegativeInteger(body.ahead_by) || !isNonNegativeInteger(body.behind_by)) {
    throw invalidComparison();
  }

  const commits: ComparedCommit[] = [];
  for (const entry of body.commits) {
    commits.push(readComparedCommit(entry));
  }

  return {
    aheadBy: body.ahead_by,
    behindBy: body.behind_by,
    commits,
  };
}

function readComparedCommit(entry: { sha: string; commit: { message: string } }): ComparedCommit {
  const message = readMessage(entry.commit);
  if (typeof entry.sha !== "string" || entry.sha.length === 0 || typeof message !== "string") {
    throw invalidComparison();
  }
  return { sha: entry.sha, message };
}

function readMessage(commit: { message: string }): string {
  if (typeof commit !== "object" || commit === null) {
    throw invalidComparison();
  }
  return commit.message;
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function invalidComparison(): AppError {
  return new AppError("invalid_comparison", "invalid comparison");
}
