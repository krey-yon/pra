ALTER TABLE strivon.app_configuration
  ADD COLUMN monthly_budget_usd numeric(12, 4),
  ADD COLUMN budget_policy text NOT NULL DEFAULT 'hold' CHECK (budget_policy IN ('hold', 'fallback'));

ALTER TABLE strivon.console_repository
  ADD COLUMN monthly_budget_usd numeric(12, 4),
  ADD COLUMN budget_policy text NOT NULL DEFAULT 'hold' CHECK (budget_policy IN ('hold', 'fallback'));
