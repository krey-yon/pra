CREATE TABLE strivon.repo_index_state (
  source_host text NOT NULL,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  owner text NOT NULL,
  repository text NOT NULL,
  commit_sha text,
  status text NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'indexing', 'ready', 'failed')),
  file_count integer NOT NULL DEFAULT 0 CHECK (file_count >= 0),
  chunk_count integer NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  last_error_code text,
  indexed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (source_host, installation_id, owner, repository)
);

-- Restrict conversion to text elements whose representation is independent of session settings.
CREATE FUNCTION strivon.index_symbol_text(text[]) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$ SELECT pg_catalog.array_to_string($1, ' ') $$;

CREATE TABLE strivon.repo_code_chunk (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_host text NOT NULL,
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  owner text NOT NULL,
  repository text NOT NULL,
  path text NOT NULL,
  blob_sha text NOT NULL,
  symbol_names text[] NOT NULL DEFAULT '{}',
  start_line integer NOT NULL CHECK (start_line > 0),
  end_line integer NOT NULL CHECK (end_line >= start_line),
  content text NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(content, '') || ' ' || strivon.index_symbol_text(symbol_names))
  ) STORED,
  indexed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX repo_code_chunk_scope_path ON strivon.repo_code_chunk (
  source_host,
  installation_id,
  owner,
  repository,
  path
);
CREATE INDEX repo_code_chunk_tsv ON strivon.repo_code_chunk USING GIN (tsv);
