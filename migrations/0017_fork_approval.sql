ALTER TABLE strivon.console_repository
  ADD COLUMN approval_mode text NOT NULL DEFAULT 'forks'
    CHECK (approval_mode IN ('forks', 'none', 'all'));

ALTER TABLE strivon.review_run
  ADD COLUMN approved_by text,
  ADD COLUMN approved_at timestamptz;
