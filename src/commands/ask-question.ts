import { parseBotMention } from "./bot-mention.ts";
import { parseSlashCommand } from "./slash-command.ts";

export function parseAskQuestion(body: string, botLogin: string): string | null {
  const command = parseSlashCommand(body);
  if (command !== null) {
    if (command.name === "ask" && command.rest.length > 0) {
      return command.rest;
    }
    return null;
  }
  const mention = parseBotMention(body, botLogin);
  if (mention === null) {
    return null;
  }
  const mentionCommand = parseSlashCommand(mention);
  if (mentionCommand !== null) {
    if (mentionCommand.name === "ask" && mentionCommand.rest.length > 0) {
      return mentionCommand.rest;
    }
    return null;
  }
  if (mention.length > 0) {
    return mention;
  }
  return null;
}
