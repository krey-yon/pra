import { PgBoss } from "pg-boss";

export const workQueueName = "pra.work";

export async function startWorkQueue(boss: { start: () => Promise<unknown> }): Promise<void> {
  await boss.start();
}

export function openWorkQueue(databaseUrl: string): PgBoss {
  return new PgBoss(databaseUrl);
}
