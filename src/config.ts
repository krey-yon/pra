const defaultListenPort = 7224;
const defaultDatabaseUrl = "postgres://pra:pra@127.0.0.1:5433/pra";

export type Config = {
  port: number;
  role: "web" | "worker";
  databaseUrl: string;
};

export function loadConfig(): Config {
  return {
    port: readListenPort(process.env.PORT),
    role: readRole(process.env.ROLE),
    databaseUrl: readDatabaseUrl(process.env.DATABASE_URL),
  };
}

function readListenPort(portText: string | undefined): number {
  if (portText === undefined) {
    return defaultListenPort;
  }
  return parseListenPort(portText);
}

function parseListenPort(portText: string): number {
  if (isPositiveIntegerText(portText)) {
    return Number(portText);
  }
  return defaultListenPort;
}

function isPositiveIntegerText(portText: string): boolean {
  return /^[1-9]\d*$/.test(portText) && Number.isSafeInteger(Number(portText));
}

function readRole(role: string | undefined): "web" | "worker" {
  if (role === "worker") {
    return "worker";
  }
  return "web";
}

function readDatabaseUrl(databaseUrl: string | undefined): string {
  if (databaseUrl === undefined) {
    return defaultDatabaseUrl;
  }
  return databaseUrl;
}
