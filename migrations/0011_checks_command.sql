ALTER TABLE strivon.review_run
  DROP CONSTRAINT IF EXISTS review_run_command_check,
  ADD CONSTRAINT review_run_command_check CHECK (command IN ('review', 'describe', 'ask', 'diagram', 'checks'));
