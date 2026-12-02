import { expect, test } from "vitest";
import {
  buildDiagramModuleTree,
  buildDiagramSourceLinks,
  compileDiagramToMermaid,
} from "./mermaid.ts";

test("compileDiagramToMermaid emits subgraphs, GitHub click URLs, and PR highlighting", () => {
  const graph = {
    groups: [{ id: "agent", label: "Agent Runtime", description: null }],
    nodes: [
      {
        id: "runner",
        label: "JobRunner",
        type: "entrypoint",
        description: "Forwards pageUrl",
        groupId: "agent",
        path: "src/agent/job.runner.ts",
        shape: "box" as const,
        changed: true,
      },
      {
        id: "bag",
        label: "ArtifactBag",
        type: "store",
        description: "Working memory store",
        groupId: "agent",
        path: "src/agent/artifacts.ts",
        shape: "database" as const,
        changed: true,
      },
      {
        id: "github",
        label: "GitHub API",
        type: "external",
        description: null,
        groupId: null,
        path: null,
        shape: "circle" as const,
        changed: false,
      },
    ],
    edges: [
      {
        from: "runner",
        to: "bag",
        label: "reads & updates",
        style: "solid" as const,
        evidencePath: "src/agent/agent.service.ts",
      },
    ],
  };

  const target = { owner: "krey-yon", repository: "Aira_Cloud", headSha: "2d2d0e5" };
  const mermaid = compileDiagramToMermaid(graph, target);

  expect(mermaid).toContain("flowchart LR");
  expect(mermaid).toContain('subgraph agent["Agent Runtime"]');
  expect(mermaid).toContain('bag[("ArtifactBag<br/>agent/artifacts.ts")]');
  expect(mermaid).toContain(
    'click runner "https://github.com/krey-yon/Aira_Cloud/blob/2d2d0e5/src/agent/job.runner.ts"',
  );
  expect(mermaid).toContain("class runner,bag modified;");
  expect(mermaid).toContain("class github external;");

  const links = buildDiagramSourceLinks(graph, target);
  expect(links).toHaveLength(2);
  expect(links[0]?.changed).toBe(true);

  const tree = buildDiagramModuleTree(graph);
  expect(tree).toContain("[ MODULE TREE ]");
  expect(tree).toContain("job.runner.ts");
});
