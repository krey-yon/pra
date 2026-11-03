import { claimActorLease, getActorLease, type ActorLease } from "./actor-lease.ts";

export type FencedWrite = {
  pullRequestKey: string;
  holderId: string;
  epoch: number;
  body: string;
};

export function fenceGithubWrite(input: {
  pullRequestKey: string;
  holderId: string;
  epoch: number;
  body: string;
}): FencedWrite | null {
  const lease = getActorLease(input.pullRequestKey);
  if (lease === undefined) {
    return null;
  }
  if (lease.holderId !== input.holderId || lease.epoch !== input.epoch) {
    return null;
  }
  return {
    pullRequestKey: input.pullRequestKey,
    holderId: input.holderId,
    epoch: input.epoch,
    body: input.body,
  };
}

export function claimWorkAndLease(input: {
  pullRequestKey: string;
  holderId: string;
}): ActorLease | null {
  return claimActorLease(input);
}

export function stopPublishWhenLeaseLost(input: {
  pullRequestKey: string;
  holderId: string;
  epoch: number;
  body: string;
}): "published" | "stopped" {
  return fenceGithubWrite(input) === null ? "stopped" : "published";
}
