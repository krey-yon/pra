-- R6: per-bundle durable checkpoints so retries resume completed bundles at the same head SHA.
CREATE TABLE IF NOT EXISTS strivon.review_bundle_checkpoint (
  run_id UUID NOT NULL REFERENCES strivon.review_run(id) ON DELETE CASCADE,
  bundle_index INTEGER NOT NULL CHECK (bundle_index >= 0),
  head_sha TEXT NOT NULL,
  bundle_key TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, bundle_index)
);

CREATE INDEX IF NOT EXISTS review_bundle_checkpoint_run_head_idx
  ON strivon.review_bundle_checkpoint (run_id, head_sha);
