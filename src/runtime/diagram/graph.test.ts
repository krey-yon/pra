import { expect, test } from "vitest";
import { normalizeDiagramText, parseDiagramPayload } from "./graph.ts";

test("parseDiagramPayload parses fenced JSON and normalizes fields", () => {
  const raw = `\`\`\`json
  {
    "explanation": "Wires working memory into LLM steps.",
    "graph": {
      "groups": [{ "id": "agent_core", "label": "Agent Core", "description": null }],
      "nodes": [
        { "id": "runner", "label": "JobRunner", "type": "entrypoint", "description": "Starts run", "groupId": "agent_core", "path": "./src/agent/job.runner.ts", "shape": "box", "changed": true },
        { "id": "bag", "label": "ArtifactBag", "type": "memory", "description": null, "groupId": "agent_core", "path": "src/agent/artifacts.ts", "shape": "database" }
      ],
      "edges": [
        { "from": "runner", "to": "bag", "label": "ingests", "style": "solid", "evidencePath": "src/agent/agent.service.ts" }
      ]
    }
  }
  \`\`\``;

  const parsed = parseDiagramPayload(raw);
  expect(parsed.errors).toEqual([]);
  expect(parsed.payload?.graph.nodes[0]?.path).toBe("src/agent/job.runner.ts");
  expect(parsed.payload?.graph.nodes[1]?.shape).toBe("database");
  expect(parsed.payload?.graph.edges[0]?.evidencePath).toBe("src/agent/agent.service.ts");
});

test("parseDiagramPayload rejects empty or malformed payloads", () => {
  expect(parseDiagramPayload("not json").payload).toBeNull();
  expect(parseDiagramPayload('{"nodes": []}').payload).toBeNull();
  expect(normalizeDiagramText("hello\n\tworld", 10)).toBe("hello w...");
});
