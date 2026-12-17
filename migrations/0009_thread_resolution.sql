ALTER TABLE strivon.pr_finding_memory
  ALTER COLUMN external_comment_id TYPE text USING external_comment_id::text,
  ADD COLUMN IF NOT EXISTS thread_node_id text;

CREATE INDEX IF NOT EXISTS pr_finding_memory_thread ON strivon.pr_finding_memory (
  source_host,
  installation_id,
  owner,
  repository,
  pr_number,
  thread_node_id
);
