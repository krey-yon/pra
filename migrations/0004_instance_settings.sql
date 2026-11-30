CREATE TABLE strivon.instance_network (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  public_url text,
  domains jsonb NOT NULL DEFAULT '[]',
  server_ip text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO strivon.instance_network(singleton) VALUES(true);

CREATE TABLE strivon.model_connection (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES strivon.organization(id) ON DELETE CASCADE,
  provider text NOT NULL,
  model_id text NOT NULL,
  base_url text NOT NULL DEFAULT '',
  ciphertext text NOT NULL,
  tested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id, provider, model_id, base_url)
);
-- Existing connections keep their encrypted payload and encryption context.
INSERT INTO strivon.model_connection(org_id,provider,model_id,ciphertext,tested_at)
SELECT org_id,'legacy','legacy',model_ciphertext,model_tested_at
FROM strivon.app_configuration WHERE model_ciphertext IS NOT NULL AND model_tested_at IS NOT NULL;
