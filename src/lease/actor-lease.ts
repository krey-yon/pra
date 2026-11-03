export type ActorLease = {
  pullRequestKey: string;
  holderId: string;
  epoch: number;
};

const leases = new Map<string, ActorLease>();

export function claimActorLease(input: {
  pullRequestKey: string;
  holderId: string;
}): ActorLease | null {
  const current = leases.get(input.pullRequestKey);
  if (current === undefined) {
    const lease: ActorLease = {
      pullRequestKey: input.pullRequestKey,
      holderId: input.holderId,
      epoch: 1,
    };
    leases.set(input.pullRequestKey, lease);
    return lease;
  }
  if (current.holderId === input.holderId) {
    return current;
  }
  return null;
}

export function renewActorLease(input: {
  pullRequestKey: string;
  holderId: string;
  epoch: number;
}): ActorLease | null {
  const current = leases.get(input.pullRequestKey);
  if (current === undefined) {
    return null;
  }
  if (current.holderId !== input.holderId || current.epoch !== input.epoch) {
    return null;
  }
  return current;
}

export function releaseActorLease(input: {
  pullRequestKey: string;
  holderId: string;
  epoch: number;
}): boolean {
  const current = leases.get(input.pullRequestKey);
  if (current === undefined) {
    return false;
  }
  if (current.holderId !== input.holderId || current.epoch !== input.epoch) {
    return false;
  }
  leases.delete(input.pullRequestKey);
  return true;
}

export function getActorLease(pullRequestKey: string): ActorLease | undefined {
  return leases.get(pullRequestKey);
}

export function clearActorLeases(): void {
  leases.clear();
}
