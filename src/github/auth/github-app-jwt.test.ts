import { createVerify, generateKeyPairSync } from "node:crypto";
import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { mintGithubAppJwt } from "./github-app-jwt.ts";

test("minted jwt carries iss, iat, and exp and the signature verifies", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
  });
  const token = mintGithubAppJwt("42", privateKey, 1_700_000_000);
  const parts = token.split(".");
  expect(parts).toHaveLength(3);
  const [header, payload, signature] = parts;
  const claims: unknown = JSON.parse(Buffer.from(payload ?? "", "base64url").toString());
  expect(claims).toEqual({
    iss: "42",
    iat: 1699999940,
    exp: 1700000540,
  });
  expect(
    createVerify("RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(publicKey, Buffer.from(signature ?? "", "base64url")),
  ).toBe(true);
});

test("empty app id throws invalid app key", () => {
  const error = errorFromMint("");
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_app_key",
    message: "invalid app key",
  });
});

function errorFromMint(appId: string): unknown {
  try {
    mintGithubAppJwt(
      appId,
      "-----BEGIN PRIVATE KEY-----\nunused\n-----END PRIVATE KEY-----",
      1_700_000_000,
    );
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
