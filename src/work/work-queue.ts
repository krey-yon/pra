import { PgBoss } from "pg-boss";

export const workQueueName = "pra.work";

export async function startWorkQueue(boss: { start: () => Promise<unknown> }): Promise<void> {
  await boss.start();
}

export async function drainWorkQueue(boss: { stop: () => Promise<void> }): Promise<void> {
  await boss.stop();
}

export function openWorkQueue(databaseUrl: string): PgBoss {
  return new PgBoss(databaseUrl);
}
