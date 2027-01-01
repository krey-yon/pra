CREATE TABLE IF NOT EXISTS strivon.pr_recheck_events (
  id BIGSERIAL PRIMARY KEY,
  source_host TEXT NOT NULL,
  installation_id BIGINT NOT NULL,
  owner TEXT NOT NULL,
  repository TEXT NOT NULL,
  pr_number INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  evaluated_head TEXT NOT NULL,
  original_trigger TEXT NOT NULL,
  dependency_version_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  result TEXT NOT NULL CHECK (result IN (
    'carried_forward',
    'reproduced',
    'fix_verified',
    'unknown',
    'regressed',
    'human_disposition_retained'
  )),
  publication_action TEXT NOT NULL,
  supporting_receipt_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  contradicting_receipt_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_policy TEXT NOT NULL,
  prior_thread_link TEXT,
  preserved_disposition TEXT,
  preserved_confidence_basis TEXT,
  original_verified_at TEXT,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS pr_recheck_events_scope_issue_idx
  ON strivon.pr_recheck_events (source_host, installation_id, owner, repository, pr_number, issue_id, id DESC);
