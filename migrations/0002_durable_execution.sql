ALTER TABLE strivon.outbox_message
  ADD COLUMN queue_job_id uuid,
  ADD COLUMN consumer_accepted_at timestamptz,
  ADD COLUMN failed_at timestamptz,
  ADD COLUMN last_error_code text;

CREATE INDEX outbox_message_unaccepted ON strivon.outbox_message (available_at, dispatched_at)
  WHERE consumer_accepted_at IS NULL AND failed_at IS NULL;

CREATE TABLE strivon.review_run (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_host text NOT NULL,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  owner text NOT NULL,
  repository text NOT NULL,
  pr_number bigint NOT NULL CHECK (pr_number > 0),
  command text NOT NULL CHECK (command IN ('review','describe','ask')),
  dedupe_key text NOT NULL,
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','running','prepared','publishing','reconciling','completed','held','superseded','failed')),
  head_sha text,
  output jsonb,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  owner_token uuid,
  fence bigint NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  first_started_at timestamptz,
  schedule_after timestamptz NOT NULL DEFAULT clock_timestamp(),
  terminal_at timestamptz,
  published_at timestamptz,
  last_error_code text,
  CONSTRAINT run_identity UNIQUE (source_host,installation_id,owner,repository,pr_number,command,dedupe_key),
  CONSTRAINT run_lease_pair CHECK ((owner_token IS NULL) = (lease_expires_at IS NULL)),
  CONSTRAINT run_output_object CHECK (output IS NULL OR jsonb_typeof(output) = 'object')
);
CREATE INDEX run_recovery ON strivon.review_run (schedule_after,queued_at)
  WHERE status NOT IN ('completed','held','superseded','failed');

CREATE TABLE strivon.outbox_run (
  outbox_id uuid NOT NULL REFERENCES strivon.outbox_message(id),
  run_id uuid NOT NULL REFERENCES strivon.review_run(id),
  PRIMARY KEY (outbox_id,run_id)
);
CREATE TABLE strivon.run_event (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES strivon.review_run(id),
  event text NOT NULL,
  schema_version integer NOT NULL DEFAULT 1,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (run_id,sequence)
);
CREATE INDEX run_event_run ON strivon.run_event (run_id,sequence);

CREATE TABLE strivon.publication_intent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL UNIQUE REFERENCES strivon.review_run(id),
  marker text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('inflight','uncertain','acknowledged')),
  external_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  uncertain_at timestamptz,
  acknowledged_at timestamptz
);
CREATE TABLE strivon.publication_gate (
  source_host text NOT NULL,
  installation_id bigint NOT NULL,
  owner text NOT NULL,
  repository text NOT NULL,
  pr_number bigint NOT NULL,
  run_id uuid NOT NULL UNIQUE REFERENCES strivon.review_run(id),
  PRIMARY KEY (source_host,installation_id,owner,repository,pr_number)
);
