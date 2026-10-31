import { expect, test } from "vitest";
import { mayRunSlashCommand } from "./slash-permission.ts";

test("association member with empty logins returns true", () => {
  expect(
    mayRunSlashCommand({
      association: "member",
      senderLogin: "",
      authorLogin: "",
    }),
  ).toBe(true);
});

test("association NONE with sender ada and author ada returns true", () => {
  expect(
    mayRunSlashCommand({
      association: "NONE",
      senderLogin: "ada",
      authorLogin: "ada",
    }),
  ).toBe(true);
});

test("association NONE with sender ada and author bey returns false", () => {
  expect(
    mayRunSlashCommand({
      association: "NONE",
      senderLogin: "ada",
      authorLogin: "bey",
    }),
  ).toBe(false);
});

test("association NONE with empty logins returns false", () => {
  expect(
    mayRunSlashCommand({
      association: "NONE",
      senderLogin: "",
      authorLogin: "",
    }),
  ).toBe(false);
});
