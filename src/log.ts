import { log } from "evlog";

export function logInfo(event: string): void {
  log.info(structuredEvent(event));
}

export function logError(event: string): void {
  log.error(structuredEvent(event));
}

function structuredEvent(event: string): Record<string, unknown> {
  return { event };
}
