const defaultListenPort = 7224;
const maxListenPort = 65535;

export function publicWebhookUrl(env: NodeJS.ProcessEnv): string {
  const base = publicBaseUrl(env.PUBLIC_BASE_URL);
  if (base !== undefined) {
    return `${base}/webhooks`;
  }
  return `http://127.0.0.1:${listenPort(env.PORT)}/webhooks`;
}

function publicBaseUrl(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) {
    return undefined;
  }
  return trimTrailingSlash(value);
}

function trimTrailingSlash(value: string): string {
  if (value.endsWith("/")) {
    return value.slice(0, -1);
  }
  return value;
}

function listenPort(portText: string | undefined): number {
  if (portText === undefined || !isListenPort(portText)) {
    return defaultListenPort;
  }
  return Number(portText);
}

function isListenPort(portText: string): boolean {
  if (!/^[1-9]\d*$/.test(portText)) {
    return false;
  }
  const port = Number(portText);
  return Number.isSafeInteger(port) && port <= maxListenPort;
}
