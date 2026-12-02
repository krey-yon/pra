import { expect, test } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Run, Snapshot } from "../../execution/contracts.ts";
import { generatePrDiagram } from "./generator.ts";

const fakeModel = {
  id: "fixture-model",
  name: "fixture-model",
  provider: "custom",
  baseUrl: "https://example.invalid/v1",
  api: "openai-completions" as const,
  contextWindow: 128_000,
  maxTokens: 4_096,
  reasoning: false,
  input: ["text" as const],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

function assistantReply(text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input: 100,
      output: 80,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 180,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

const run: Run = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceHost: "github.com",
  installationId: 1,
  owner: "krey-yon",
  repository: "Aira_Cloud",
  prNumber: 30,
  command: "diagram",
  requestedHead: "2d2d0e5",
  headSha: "2d2d0e5",
  actor: "krey-yon",
  question: null,
  dedupeKey: "comment:1:diagram",
  status: "running",
  output: null,
  attempts: 1,
};

const snapshot: Snapshot = {
  headSha: "2d2d0e5",
  baseSha: "1111111",
  title: "feat(agent): dynamic working memory",
  body: "",
  state: "open",
  isFork: false,
  draft: false,
  partial: false,
  trustedInstructions: "",
  files: [
    {
      path: "src/agent/agent.service.ts",
      status: "modified",
      additions: 9,
      deletions: 2,
      changedLines: [88],
      patch: "@@ -80,2 +80,4 @@\n+prepareStep: () => {}",
    },
    {
      path: "src/agent/artifacts.ts",
      status: "modified",
      additions: 20,
      deletions: 5,
      changedLines: [11],
      patch: "@@ -1,2 +1,4 @@\n+export class ArtifactBag {}",
    },
  ],
};

test("generatePrDiagram retries on invalid output and compiles verified GitHub Mermaid links", async () => {
  let calls = 0;
  const complete = async () => {
    calls++;
    if (calls === 1) return assistantReply("not json");
    return assistantReply(
      JSON.stringify({
        explanation: "AgentService reads ArtifactBag into prepareStep.",
        graph: {
          groups: [{ id: "agent", label: "Agent", description: null }],
          nodes: [
            {
              id: "svc",
              label: "AgentService",
              type: "service",
              description: "Step loop",
              groupId: "agent",
              path: "src/agent/agent.service.ts",
              shape: "box",
            },
            {
              id: "bag",
              label: "ArtifactBag",
              type: "store",
              description: "Working memory",
              groupId: "agent",
              path: "src/agent/artifacts.ts",
              shape: "database",
            },
          ],
          edges: [
            {
              from: "svc",
              to: "bag",
              label: "reads",
              style: "solid",
              evidencePath: "src/agent/agent.service.ts",
            },
          ],
        },
      }),
    );
  };

  const out = await generatePrDiagram({
    run,
    snapshot,
    model: fakeModel,
    complete,
    provider: "custom",
    modelId: "fixture-model",
    budget: 32_000,
    maxTokens: 2_000,
    compactionThresholdBytes: 24_000,
    signal: AbortSignal.timeout(5_000),
  });

  expect(calls).toBe(2);
  expect(out.diagram.mermaid).toContain("click svc");
  expect(out.diagram.mermaid).toContain(
    "https://github.com/krey-yon/Aira_Cloud/blob/2d2d0e5/src/agent/agent.service.ts",
  );
  expect(out.diagram.tree).toContain("[ MODULE TREE ]");
  expect(out.diagram.sourceLinks).toHaveLength(2);
});

test("generatePrDiagram falls back cleanly to snapshot module graph if model fails twice", async () => {
  const out = await generatePrDiagram({
    run,
    snapshot,
    model: fakeModel,
    complete: async () => assistantReply("broken"),
    provider: "custom",
    modelId: "fixture-model",
    budget: 32_000,
    maxTokens: 2_000,
    compactionThresholdBytes: 24_000,
    signal: AbortSignal.timeout(5_000),
  });

  expect(out.diagram.mermaid).toContain("flowchart LR");
  expect(out.diagram.sourceLinks).toHaveLength(2);
});
