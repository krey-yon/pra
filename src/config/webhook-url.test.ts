import { expect, test } from "vitest";
import { publicWebhookUrl } from "./webhook-url.ts";

test("PUBLIC_BASE_URL=https://hooks.example returns https://hooks.example/webhooks", () => {
  expect(publicWebhookUrl({ PUBLIC_BASE_URL: "https://hooks.example" })).toBe(
    "https://hooks.example/webhooks",
  );
});

test("PUBLIC_BASE_URL with a trailing slash does not produce a double slash", () => {
  expect(publicWebhookUrl({ PUBLIC_BASE_URL: "https://hooks.example/" })).toBe(
    "https://hooks.example/webhooks",
  );
});

test("missing base and PORT=9 returns http://127.0.0.1:9/webhooks", () => {
  expect(publicWebhookUrl({ PORT: "9" })).toBe("http://127.0.0.1:9/webhooks");
});

test("missing both returns http://127.0.0.1:7224/webhooks", () => {
  expect(publicWebhookUrl({})).toBe("http://127.0.0.1:7224/webhooks");
});
