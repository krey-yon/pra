ALTER TABLE strivon.console_repository
  ADD COLUMN max_concurrent_runs integer NOT NULL DEFAULT 2
    CHECK (max_concurrent_runs >= 1 AND max_concurrent_runs <= 20),
  ADD COLUMN hourly_run_limit integer NOT NULL DEFAULT 0
    CHECK (hourly_run_limit >= 0);
