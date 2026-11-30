import { expect, test } from "vitest";
import { domainName, validateNetwork } from "./network.ts";

test("domain settings normalize the primary hostname and retain recovery IP", () => {
  expect(
    validateNetwork({
      publicUrl: "https://Reviews.Example.com",
      domains: ["PR.example.com", "pr.example.com"],
      serverIp: "8.8.8.8",
    }),
  ).toEqual({
    publicUrl: "https://reviews.example.com",
    domains: ["reviews.example.com", "pr.example.com"],
    serverIp: "8.8.8.8",
  });
  expect(validateNetwork({ publicUrl: "", domains: [], serverIp: "" })).toEqual({
    publicUrl: null,
    domains: [],
    serverIp: "",
  });
});
test.each([
  "http://example.com",
  "https://user:secret@example.com",
  "https://example.com/path",
  "https://example.com:8443",
  "https://example.com/?token=x",
  "https://localhost",
  "https://127.0.0.1",
  "https://*.example.com",
])("unsafe or non-root primary URL rejected: %s", (publicUrl) => {
  expect(() => validateNetwork({ publicUrl, domains: [], serverIp: "" })).toThrow();
});
test.each([
  "example.com/path",
  "-invalid.example.com",
  "host.local",
  "host.localhost",
  "example.com:443",
  "example.com\nother.com",
  "a..example.com",
])("invalid domain rejected: %s", (name) => {
  expect(() => domainName(name)).toThrow();
});
test("domain count and IP values are bounded", () => {
  expect(() =>
    validateNetwork({
      publicUrl: "https://primary.example.com",
      domains: Array.from({ length: 10 }, (_, i) => `d${i}.example.com`),
      serverIp: "",
    }),
  ).toThrow();
  expect(() => validateNetwork({ publicUrl: "", domains: [], serverIp: "999.999.1.1" })).toThrow();
});
