import { audit } from "./audit.ts";
import { inTransaction } from "../db/transaction.ts";
import type { ConsoleUser } from "./types.ts";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import type { Pool } from "pg";
import { AppError } from "../errors/app-error.ts";

export type NetworkSettings = { publicUrl: string | null; domains: string[]; serverIp: string };
const invalid = () =>
  new AppError(
    "invalid_connection",
    "Enter a public HTTPS domain URL, up to 10 domain names, and a valid server IP address.",
  );
export function domainName(value: string): string {
  const name = value.trim().toLowerCase().replace(/\.$/, "");
  if (
    name.length > 253 ||
    !name.includes(".") ||
    isIP(name) ||
    !name.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    name.endsWith(".localhost") ||
    name.endsWith(".local")
  )
    throw invalid();
  return name;
}
export function validateNetwork(value: Record<string, unknown>): NetworkSettings {
  if (
    typeof value.publicUrl !== "string" ||
    typeof value.serverIp !== "string" ||
    !Array.isArray(value.domains) ||
    value.domains.length > 10 ||
    value.domains.some((d) => typeof d !== "string")
  )
    throw invalid();
  const serverIp = value.serverIp.trim();
  if (serverIp && !isIP(serverIp)) throw invalid();
  const domains = [...new Set((value.domains as string[]).filter((d) => d.trim()).map(domainName))];
  let publicUrl: string | null = null;
  if (value.publicUrl.trim()) {
    let url: URL;
    try {
      url = new URL(value.publicUrl.trim());
    } catch {
      throw invalid();
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw invalid();
    const primary = domainName(url.hostname);
    if (!domains.includes(primary)) domains.unshift(primary);
    publicUrl = `https://${primary}`;
  }
  if (domains.length > 10) throw invalid();
  return { publicUrl, domains, serverIp };
}
export class NetworkStore {
  private readonly pool: Pool;
  constructor(pool: Pool) {
    this.pool = pool;
  }
  async get(): Promise<NetworkSettings> {
    const result = await this.pool.query<{
      public_url: string | null;
      domains: string[];
      server_ip: string;
    }>("SELECT public_url,domains,server_ip FROM strivon.instance_network WHERE singleton");
    const row = result.rows[0];
    return {
      publicUrl: row?.public_url ?? null,
      domains: row?.domains ?? [],
      serverIp: row?.server_ip ?? "",
    };
  }
  async save(value: Record<string, unknown>, actor: ConsoleUser): Promise<NetworkSettings> {
    const settings = validateNetwork(value);
    await inTransaction(this.pool, async (client) => {
      await client.query(
        "UPDATE strivon.instance_network SET public_url=$1,domains=$2,server_ip=$3,updated_at=clock_timestamp() WHERE singleton",
        [settings.publicUrl, JSON.stringify(settings.domains), settings.serverIp],
      );
      await audit(client, actor.orgId, actor.email, "Updated network", "Instance");
    });
    return settings;
  }
  async dns(domain: string, serverIp: string) {
    const name = domainName(domain);
    if (!isIP(serverIp))
      throw new AppError(
        "invalid_connection",
        "Enter your server's public IP address before checking DNS.",
      );
    const addresses = await Promise.race([
      lookup(name, { all: true })
        .then((rows) => rows.map((row) => row.address))
        .catch(() => [] as string[]),
      new Promise<string[]>((resolve) => {
        const timer = setTimeout(() => resolve([]), 5000);
        timer.unref();
      }),
    ]);
    return { domain: name, addresses, matches: addresses.includes(serverIp), expected: serverIp };
  }
}
