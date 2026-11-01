import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { storeReviewArtifact } from "./review-artifact.ts";
test("stores a validated review artifact", () => { expect(storeReviewArtifact("a.ts", "race on the map")).toEqual({ path: "a.ts", body: "race on the map" }); });
test("rejects an empty artifact", () => { expect(() => storeReviewArtifact("a.ts", " ")).toThrow(AppError); });
