import { publishInlineComment } from "./inline-comment.ts";
export function skipUnplacedInline(path: string, line: number, body: string, changedLines: readonly number[]): "published" | "skipped" {
  return publishInlineComment(path, line, body, changedLines) === null ? "skipped" : "published";
}
