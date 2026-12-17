ALTER TABLE strivon.model_connection
  ADD COLUMN cooldown_until timestamptz,
  ADD COLUMN consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0);

ALTER TABLE strivon.app_configuration
  ADD COLUMN fallback_connection_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN context_fallback_connection_id uuid;
