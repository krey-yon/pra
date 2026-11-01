export const hotWorkReadIndexSql =
  "create index if not exists work_item_hot_reads on work_item (state, dedupe_key)";
