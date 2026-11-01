export type SlashCommandName = "review" | "describe" | "ask" | "triage" | "verify" | "help";

export type SlashCommand = {
  name: SlashCommandName;
  rest: string;
};

export function parseSlashCommand(body: string): SlashCommand | null {
  const trimmed = body.trimStart();
  const end = trimmed.search(/\s/);
  const token = end === -1 ? trimmed : trimmed.slice(0, end);
  if (!token.startsWith("/")) {
    return null;
  }
  const name = token.slice(1);
  if (!isSlashCommandName(name)) {
    return null;
  }
  return {
    name,
    rest: trimmed.slice(token.length).trim(),
  };
}

function isSlashCommandName(value: string): value is SlashCommandName {
  if (value === "review") {
    return true;
  }
  if (value === "describe") {
    return true;
  }
  if (value === "ask") {
    return true;
  }
  if (value === "triage") {
    return true;
  }
  if (value === "verify") {
    return true;
  }
  if (value === "help") {
    return true;
  }
  return false;
}
