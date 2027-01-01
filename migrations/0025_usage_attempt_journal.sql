-- Plan 02: durable per-attempt usage journal for exact idempotent settlement and reconciliation.
CREATE TABLE IF NOT EXISTS strivon.usage_attempt (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES strivon.review_run(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  logical_step_id TEXT NOT NULL,
  reservation_id UUID REFERENCES strivon.budget_reservation(id) ON DELETE SET NULL,
  lease_epoch BIGINT NOT NULL DEFAULT 0,
  route_key TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('review','repair','verify','compact','join','utility')),
  request_bytes INT NOT NULL CHECK (request_bytes >= 0),
  predicted_input INT NOT NULL CHECK (predicted_input >= 0),
  output_limit INT NOT NULL CHECK (output_limit >= 0),
  measured_input INT CHECK (measured_input IS NULL OR measured_input >= 0),
  ordinary_tokens INT CHECK (ordinary_tokens IS NULL OR ordinary_tokens >= 0),
  cache_read_tokens INT CHECK (cache_read_tokens IS NULL OR cache_read_tokens >= 0),
  cache_write_tokens INT CHECK (cache_write_tokens IS NULL OR cache_write_tokens >= 0),
  generated_tokens INT CHECK (generated_tokens IS NULL OR generated_tokens >= 0),
  reserved_micros BIGINT NOT NULL CHECK (reserved_micros >= 0),
  cost_micros BIGINT CHECK (cost_micros IS NULL OR cost_micros >= 0),
  pricing_version TEXT,
  status TEXT NOT NULL CHECK (status IN ('reserved','sent','known','uncertain','released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  settled_at TIMESTAMPTZ,
  UNIQUE (run_id, call_id)
);

CREATE INDEX IF NOT EXISTS usage_attempt_run_status
  ON strivon.usage_attempt (run_id, status);

CREATE INDEX IF NOT EXISTS usage_attempt_reservation
  ON strivon.usage_attempt (reservation_id);
