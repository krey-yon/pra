-- Application-owned durable intake. Queue transport is intentionally separate.
CREATE TABLE strivon.webhook_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_host text NOT NULL,
  delivery_id text NOT NULL,
  event text NOT NULL,
  body_sha256 text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT webhook_delivery_identity UNIQUE (source_host, delivery_id)
);

CREATE TABLE strivon.outbox_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES strivon.webhook_delivery(id),
  topic text NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version > 0),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_token uuid,
  lease_expires_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  dispatched_at timestamptz,
  CONSTRAINT outbox_delivery_topic UNIQUE (delivery_id, topic),
  CONSTRAINT outbox_lease_pair CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);

CREATE INDEX outbox_message_ready ON strivon.outbox_message (available_at, created_at)
  WHERE dispatched_at IS NULL;
