import { expect, test } from "vitest";
import { indexSymbols } from "./symbol-index.ts";

test("indexes function and class names in a checkout", () => {
  const hits = indexSymbols([
    { path: "src/app.ts", text: "export function startApp() {}\nexport class Server {}\n" },
  ]);
  expect(hits).toEqual([
    { name: "startApp", path: "src/app.ts" },
    { name: "Server", path: "src/app.ts" },
  ]);
});
