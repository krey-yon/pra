-- R4: count real execution starts, not queued rows.
ALTER TABLE strivon.review_run
  ADD COLUMN execution_generation integer NOT NULL DEFAULT 1
    CHECK (execution_generation >= 1);

CREATE TABLE strivon.run_start (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES strivon.review_run(id),
  execution_generation integer NOT NULL CHECK (execution_generation >= 1),
  source_host text NOT NULL,
  installation_id bigint NOT NULL,
  owner text NOT NULL,
  repository text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (run_id, execution_generation)
);
CREATE INDEX run_start_scope ON strivon.run_start
  (source_host, installation_id, owner, repository, started_at);

-- Seed known first starts once. Earlier starts of already-replayed runs are unknowable.
INSERT INTO strivon.run_start
  (run_id, execution_generation, source_host, installation_id, owner, repository, started_at)
SELECT id, 1, source_host, installation_id, owner, repository, first_started_at
FROM strivon.review_run
WHERE first_started_at IS NOT NULL
ON CONFLICT DO NOTHING;
