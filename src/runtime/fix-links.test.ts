import { expect, test } from "vitest";
import {
  buildAiFixPrompt,
  buildClaudeFixUrl,
  buildCodexFixUrl,
  formatPromptToggleBlock,
} from "./fix-links.ts";

test("fix links redact secrets, strip large code blocks, and stay under 1500 chars", () => {
  const ctx = {
    owner: "acme",
    repository: "widget",
    prNumber: 42,
    headBranch: "feat/memory",
    finding: {
      path: "src/auth.ts",
      line: 18,
      severity: "high" as const,
      body: `Token ghp_secret1234567890abcdef leaked.\n\`\`\`suggestion\n${"x".repeat(1200)}\n\`\`\`\n${"Detail ".repeat(200)}`,
    },
  };

  const claude = buildClaudeFixUrl(ctx);
  const codex = buildCodexFixUrl(ctx);
  expect(claude.startsWith("https://claude.ai/code?")).toBe(true);
  expect(codex.startsWith("https://chatgpt.com/codex?")).toBe(true);
  expect(claude.length).toBeLessThanOrEqual(1_480);
  expect(codex.length).toBeLessThanOrEqual(1_480);
  expect(claude).not.toContain("ghp_secret");
  expect(codex).not.toContain("ghp_secret");
  expect(decodeURIComponent(claude)).toContain("acme/widget");
  expect(decodeURIComponent(codex)).toContain("feat/memory");
});

test("formatPromptToggleBlock wraps redacted prompt cleanly in details", () => {
  const block = formatPromptToggleBlock({
    owner: "acme",
    repository: "widget",
    prNumber: 7,
    finding: {
      path: "src/db.ts",
      line: 9,
      severity: "medium",
      body: "Missing postgres://user:supersecret@localhost/db guard.",
    },
  });
  expect(block).toContain("<details>");
  expect(block).toContain("<summary>Prompt To Fix With AI</summary>");
  expect(block).not.toContain("supersecret");
  expect(
    buildAiFixPrompt({
      owner: "acme",
      repository: "widget",
      prNumber: 7,
      finding: { path: "src/db.ts", line: 9, severity: "medium", body: "Check null." },
    }),
  ).toContain("Path: src/db.ts");
});
