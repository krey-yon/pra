ALTER TABLE strivon.pr_finding_memory
  DROP CONSTRAINT IF EXISTS pr_finding_memory_status_check;

ALTER TABLE strivon.pr_finding_memory
  ADD CONSTRAINT pr_finding_memory_status_check CHECK (
    status IN ('open', 'resolved', 'dismissed', 'false_positive', 'wontfix')
  );

ALTER TABLE strivon.pr_finding_memory
  ADD COLUMN IF NOT EXISTS external_comment_id bigint;

CREATE INDEX IF NOT EXISTS pr_finding_memory_comment ON strivon.pr_finding_memory (
  source_host,
  installation_id,
  owner,
  repository,
  pr_number,
  external_comment_id
) WHERE external_comment_id IS NOT NULL;
