ALTER TABLE strivon.pr_finding_memory
  ADD COLUMN external_comment_id text,
  ADD COLUMN thread_node_id text;

CREATE INDEX pr_finding_memory_thread ON strivon.pr_finding_memory (
  source_host,
  installation_id,
  owner,
  repository,
  pr_number,
  thread_node_id
);
