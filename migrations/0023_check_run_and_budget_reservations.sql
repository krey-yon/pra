-- R7: persist GitHub check run ID for in-place POST -> PATCH updates.
-- R5: atomic budget reservations so concurrent runs cannot breach monthly spend caps.
ALTER TABLE strivon.review_run
  ADD COLUMN IF NOT EXISTS check_run_id TEXT;

CREATE TABLE IF NOT EXISTS strivon.budget_reservation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES strivon.review_run(id) ON DELETE CASCADE,
  org_id UUID NOT NULL,
  installation_id BIGINT NOT NULL,
  owner TEXT NOT NULL,
  repository TEXT NOT NULL,
  reserved_usd NUMERIC(12,6) NOT NULL CHECK (reserved_usd >= 0),
  actual_usd NUMERIC(12,6) CHECK (actual_usd IS NULL OR actual_usd >= 0),
  status TEXT NOT NULL CHECK (status IN ('reserved','settled','released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  settled_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp() + interval '15 minutes'
);

CREATE INDEX IF NOT EXISTS budget_reservation_org_status_created
  ON strivon.budget_reservation (org_id, status, created_at);

CREATE INDEX IF NOT EXISTS budget_reservation_repo_status_created
  ON strivon.budget_reservation (installation_id, owner, repository, status, created_at);

CREATE INDEX IF NOT EXISTS budget_reservation_run_id
  ON strivon.budget_reservation (run_id);
