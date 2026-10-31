export const workRetentionIndexSql =
  "create index if not exists work_item_retention on work_item (state, heartbeat_ms)";
