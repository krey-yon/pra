CREATE TABLE strivon.organization (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE strivon.console_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES strivon.organization(id),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  singleton_owner boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton_owner),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE strivon.console_session (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES strivon.console_user(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX console_session_expiry ON strivon.console_session(expires_at);
CREATE TABLE strivon.bootstrap_claim (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE strivon.auth_rate_limit (
  key_hash text PRIMARY KEY,
  attempts integer NOT NULL CHECK (attempts > 0),
  window_started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE strivon.app_configuration (
  org_id uuid PRIMARY KEY REFERENCES strivon.organization(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1,
  github_ciphertext text,
  model_ciphertext text,
  github_tested_at timestamptz,
  model_tested_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE strivon.console_repository (
  org_id uuid NOT NULL REFERENCES strivon.organization(id) ON DELETE CASCADE,
  github_id text NOT NULL,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  owner text NOT NULL,
  name text NOT NULL,
  url text NOT NULL,
  private boolean NOT NULL,
  default_branch text NOT NULL,
  description text,
  enabled boolean NOT NULL DEFAULT false,
  synced_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,github_id),
  UNIQUE(org_id,owner,name)
);
CREATE INDEX console_repository_enabled ON strivon.console_repository(org_id,enabled);
CREATE INDEX auth_rate_limit_expiry ON strivon.auth_rate_limit(window_started_at);
