export type InlineComment = { path: string; line: number; body: string };
export function publishInlineComment(path: string, line: number, body: string, changedLines: readonly number[]): InlineComment | null {
  if (!changedLines.includes(line)) return null;
  return { path, line, body };
}
