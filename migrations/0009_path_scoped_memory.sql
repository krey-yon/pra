ALTER TABLE strivon.repo_memory
  ADD COLUMN path_globs text[] NOT NULL DEFAULT '{}';
