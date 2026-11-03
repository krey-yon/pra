import { expect, test } from "vitest";
import { projectCiCell, renderCiWithoutModel, storeHeadCiState } from "./ci-state.ts";

test("stores head ci state", () => {
  const state = storeHeadCiState("sha", [
    { name: "build", conclusion: "failure", isAppOwnCheck: false },
    { name: "strivon", conclusion: "success", isAppOwnCheck: true },
  ]);
  expect(state.headSha).toBe("sha");
});

test("projects a ci cell from head state", () => {
  const cell = projectCiCell(
    storeHeadCiState("sha", [
      { name: "build", conclusion: "failure", isAppOwnCheck: false },
      { name: "strivon", conclusion: "success", isAppOwnCheck: true },
    ]),
  );
  expect(cell.failures).toEqual(["build"]);
  expect(cell.ok).toEqual([]);
});

test("renders ci without a model call", () => {
  expect(
    renderCiWithoutModel(
      storeHeadCiState("sha", [{ name: "build", conclusion: "success", isAppOwnCheck: false }]),
    ),
  ).toBe("CI passing");
});
