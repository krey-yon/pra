import { expect, test } from "vitest";
import type { Snapshot } from "../../execution/contracts.ts";
import { buildPrSourceIndex } from "./source-index.ts";

test("buildPrSourceIndex extracts imports, symbols, and cross-file callers deterministically", () => {
  const snapshot: Snapshot = {
    headSha: "abc123",
    baseSha: "def456",
    title: "feat: wire working memory",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    partial: false,
    trustedInstructions: "",
    impactSummary: "- `ArtifactBag` (src/agent/artifacts.ts) | callers: src/agent/agent.service.ts",
    files: [
      {
        path: "src/agent/artifacts.ts",
        status: "modified",
        additions: 20,
        deletions: 4,
        changedLines: [1, 2],
        patch: [
          "@@ -1,3 +1,5 @@",
          "+import { z } from 'zod';",
          "+export class ArtifactBag {",
          "+  ingestToolResult() {}",
          "+}",
        ].join("\n"),
      },
    ],
  };

  const idx = buildPrSourceIndex(snapshot);
  expect(idx.entries[0]?.imports).toContain("zod");
  expect(idx.entries[0]?.symbols).toContain("ArtifactBag");
  expect(idx.extraKnownPaths).toContain("src/agent/agent.service.ts");
  expect(idx.formattedBlock).toContain("CHANGED FILES (1 total):");
});
