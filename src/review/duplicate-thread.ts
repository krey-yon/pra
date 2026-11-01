export type DefectThread = { defectKey: string; createdAt: number; commentId: number };
export function keepOldestThread(threads: readonly DefectThread[]): DefectThread[] {
  const oldest = new Map<string, DefectThread>();
  for (const thread of threads) {
    const current = oldest.get(thread.defectKey);
    if (current === undefined || thread.createdAt < current.createdAt) oldest.set(thread.defectKey, thread);
  }
  return [...oldest.values()];
}
