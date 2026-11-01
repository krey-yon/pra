import { createSign } from "node:crypto";
import { AppError } from "../../errors/app-error.ts";

export function mintGithubAppJwt(appId: string, privateKeyPem: string, nowSeconds: number): string {
  if (
    appId.length === 0 ||
    !privateKeyPem.includes("BEGIN") ||
    !privateKeyPem.includes("PRIVATE KEY")
  ) {
    throw new AppError("invalid_app_key", "invalid app key");
  }
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const payload = base64UrlJson({
    iat: nowSeconds - 60,
    exp: nowSeconds + 540,
    iss: appId,
  });
  const signingInput = `${header}.${payload}`;
  const signature = createSign("RSA-SHA256").update(signingInput).sign(privateKeyPem);
  return `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
}

function base64UrlJson(value: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
