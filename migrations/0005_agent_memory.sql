CREATE TABLE strivon.pr_finding_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_host text NOT NULL,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  owner text NOT NULL,
  repository text NOT NULL,
  pr_number bigint NOT NULL CHECK (pr_number > 0),
  run_id uuid REFERENCES strivon.review_run(id) ON DELETE SET NULL,
  fingerprint text NOT NULL,
  file_path text NOT NULL,
  line integer NOT NULL,
  severity text NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  body text NOT NULL,
  head_sha text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pr_finding_memory_identity UNIQUE (
    source_host,
    installation_id,
    owner,
    repository,
    pr_number,
    fingerprint
  )
);

CREATE INDEX pr_finding_memory_pr ON strivon.pr_finding_memory (
  source_host,
  installation_id,
  owner,
  repository,
  pr_number,
  status,
  updated_at DESC
);

CREATE TABLE strivon.repo_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_host text NOT NULL,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  owner text NOT NULL,
  repository text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('convention', 'suppression')),
  pattern_key text NOT NULL,
  rule_text text NOT NULL,
  source_pr_number bigint,
  source_actor text,
  hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT repo_memory_identity UNIQUE (
    source_host,
    installation_id,
    owner,
    repository,
    kind,
    pattern_key
  )
);

CREATE INDEX repo_memory_lookup ON strivon.repo_memory (
  source_host,
  installation_id,
  owner,
  repository,
  active,
  hit_count DESC,
  updated_at DESC
);
