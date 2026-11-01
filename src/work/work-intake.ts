import { parseSlashCommand } from "../commands/slash-command.ts";
import type { WorkKind } from "./work-item.ts";

export function workKindForComment(body: string): WorkKind | null {
  const command = parseSlashCommand(body);
  if (command === null || command.name === "help") {
    return null;
  }
  return command.name;
}
