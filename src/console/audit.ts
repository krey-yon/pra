import type { PoolClient } from "pg";

export async function audit(
  client: PoolClient,
  orgId: string,
  actor: string,
  action: string,
  target: string,
) {
  await client.query(
    "INSERT INTO strivon.admin_audit_log(org_id,actor,action,target) VALUES($1,$2,$3,$4)",
    [orgId, actor, action, target],
  );
}
