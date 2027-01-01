ALTER TABLE strivon.usage_attempt
  ADD COLUMN IF NOT EXISTS attempt_ordinal integer,
  ADD COLUMN IF NOT EXISTS failure_phase text;
