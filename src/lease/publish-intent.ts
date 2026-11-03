export type PublishIntentStatus = "pending" | "accepted" | "unknown";

export type PublishIntent = {
  operationKey: string;
  workItemId: string;
  status: PublishIntentStatus;
  body: string;
};

const intents = new Map<string, PublishIntent>();

export function recordPublishIntent(input: {
  operationKey: string;
  workItemId: string;
  body: string;
}): PublishIntent {
  const existing = intents.get(input.operationKey);
  if (existing !== undefined) {
    return existing;
  }
  const intent: PublishIntent = {
    operationKey: input.operationKey,
    workItemId: input.workItemId,
    status: "pending",
    body: input.body,
  };
  intents.set(input.operationKey, intent);
  return intent;
}

export function getPublishIntent(operationKey: string): PublishIntent | undefined {
  return intents.get(operationKey);
}

export function markPublishAccepted(operationKey: string): PublishIntent {
  const intent = requireIntent(operationKey);
  intent.status = "accepted";
  return intent;
}

export function markPublishUnknown(operationKey: string): PublishIntent {
  const intent = requireIntent(operationKey);
  intent.status = "unknown";
  return intent;
}

export function clearPublishIntents(): void {
  intents.clear();
}

function requireIntent(operationKey: string): PublishIntent {
  const intent = intents.get(operationKey);
  if (intent === undefined) {
    throw new Error("missing publish intent");
  }
  return intent;
}
