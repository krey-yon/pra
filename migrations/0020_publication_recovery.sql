-- R1/R2 review reliability: bounded publication delivery state.
-- publication_attempts counts real publish requests for one run (never generation attempts).
-- publication_retry_at defers a prepared run until a proven-safe retry is due.
ALTER TABLE strivon.review_run
  ADD COLUMN publication_attempts integer NOT NULL DEFAULT 0 CHECK (publication_attempts >= 0),
  ADD COLUMN publication_retry_at timestamptz;

CREATE INDEX run_publication_retry ON strivon.review_run (publication_retry_at)
  WHERE publication_retry_at IS NOT NULL;

ALTER TABLE strivon.publication_intent
  ADD COLUMN last_rejection text,
  ADD COLUMN last_status integer;
