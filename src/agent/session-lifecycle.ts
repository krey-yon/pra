export type SessionLifecycleKind = "opened" | "turn_started" | "turn_finished" | "closed";

export type SessionLifecycleEvent = {
  kind: SessionLifecycleKind;
  sessionId: string;
};

export function createSessionLifecycle(): {
  record: (event: SessionLifecycleEvent) => void;
  events: () => readonly SessionLifecycleEvent[];
} {
  const events: SessionLifecycleEvent[] = [];
  return {
    record: (event) => {
      events.push({ kind: event.kind, sessionId: event.sessionId });
    },
    events: () => events,
  };
}
