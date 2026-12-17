-- R2: separate dispatch reservation from real eligibility, and persist bounded
-- reconciliation probes for unresolved publications.
ALTER TABLE strivon.review_run
  ADD COLUMN dispatch_reserved_until timestamptz;

-- Recovery scans eligibility, not the short dispatch reservation.
CREATE INDEX run_dispatch ON strivon.review_run (schedule_after, queued_at)
  WHERE status NOT IN ('completed','held','superseded','failed');

ALTER TABLE strivon.publication_intent
  ADD COLUMN probe_count integer NOT NULL DEFAULT 0 CHECK (probe_count >= 0),
  ADD COLUMN next_probe_at timestamptz,
  ADD COLUMN last_probe_at timestamptz,
  ADD COLUMN last_probe_outcome text;

-- Backfill existing uncertainty conservatively: the first uncertainty is never later
-- than the intent that carries it. Inflight intents are left for the runtime, which
-- distinguishes a live publisher from a crashed one when it next observes the row.
UPDATE strivon.publication_intent
SET uncertain_at = COALESCE(uncertain_at, created_at)
WHERE status = 'uncertain';

UPDATE strivon.publication_intent
SET next_probe_at = COALESCE(uncertain_at, created_at) + interval '15 seconds'
WHERE status IN ('inflight','uncertain') AND next_probe_at IS NULL;

CREATE INDEX publication_intent_probe ON strivon.publication_intent (next_probe_at)
  WHERE status IN ('inflight','uncertain');
