ALTER TABLE strivon.console_user
  DROP COLUMN singleton_owner,
  ADD COLUMN role text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','admin','member'));
CREATE UNIQUE INDEX console_single_owner ON strivon.console_user(role) WHERE role='owner';

CREATE TABLE strivon.user_invite (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  org_id uuid NOT NULL REFERENCES strivon.organization ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('member','admin')),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '24 hours')
);

CREATE TABLE strivon.admin_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES strivon.organization ON DELETE CASCADE,
  actor text NOT NULL,
  action text NOT NULL,
  target text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_audit_recent ON strivon.admin_audit_log(org_id,id DESC);
