CREATE TABLE strivon.worker_heartbeat (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX outbox_message_failed ON strivon.outbox_message (failed_at)
  WHERE failed_at IS NOT NULL;
