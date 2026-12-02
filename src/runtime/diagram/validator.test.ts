import { expect, test } from "vitest";
import { buildKnownPathSet, validateAndSanitizeDiagramGraph } from "./validator.ts";

test("validator strips hallucinated paths and marks PR-changed nodes automatically", () => {
  const { knownPaths, changedFiles } = buildKnownPathSet({
    files: [{ path: "src/agent/artifacts.ts", patch: "", changedLines: [1] }],
    impactSummary: "- `ArtifactBag` (src/agent/artifacts.ts) | callers: src/agent/agent.service.ts",
  });

  const result = validateAndSanitizeDiagramGraph(
    {
      groups: [{ id: "agent", label: "Agent", description: null }],
      nodes: [
        {
          id: "bag",
          label: "ArtifactBag",
          type: "state",
          description: null,
          groupId: "agent",
          path: "src/agent/artifacts.ts",
          shape: "database",
        },
        {
          id: "fake",
          label: "Fake",
          type: "module",
          description: null,
          groupId: "missing_group",
          path: "src/nonexistent/ghost.ts",
          shape: "box",
        },
      ],
      edges: [
        {
          from: "bag",
          to: "fake",
          label: "calls",
          style: "solid",
          evidencePath: "src/does/not/exist.ts",
        },
        {
          from: "bag",
          to: "ghost_id",
          label: "broken",
          style: "solid",
          evidencePath: null,
        },
      ],
    },
    knownPaths,
    changedFiles,
  );

  expect(result.valid).toBe(false);
  expect(result.strippedPathCount).toBe(1);
  expect(result.strippedEvidenceCount).toBe(1);
  expect(result.sanitized.nodes[0]?.changed).toBe(true);
  expect(result.sanitized.nodes[1]?.path).toBeNull();
  expect(result.sanitized.nodes[1]?.groupId).toBeNull();
  expect(result.sanitized.edges).toHaveLength(1);
});
