ALTER TABLE strivon.pr_finding_memory
  ADD COLUMN IF NOT EXISTS confidence text CHECK (confidence IN ('low', 'medium', 'high')),
  ADD COLUMN IF NOT EXISTS decision_basis text;
