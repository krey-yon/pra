ALTER TABLE strivon.pr_finding_memory
  ADD COLUMN code_line_hash text,
  ADD COLUMN rule_key text;

CREATE INDEX pr_finding_memory_content_identity ON strivon.pr_finding_memory (
  source_host,
  installation_id,
  owner,
  repository,
  pr_number,
  code_line_hash,
  rule_key
);
