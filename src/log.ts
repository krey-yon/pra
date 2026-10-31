import { log } from "evlog";
import { redactSecrets } from "./redact.ts";

export function logInfo(event: string): void {
  log.info(structuredEvent(event));
}

export function logError(event: string): void {
  log.error(structuredEvent(event));
}

function structuredEvent(event: string): Record<string, unknown> {
  return { event: loggedText(event) };
}

function loggedText(text: string): string {
  const redacted = redactSecrets(text);
  if (redacted !== text) {
    return redacted;
  }
  return text;
}
