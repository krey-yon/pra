import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { GeneratedOutput, Run } from "../execution/contracts.ts";
import { renderPrComment } from "./comment-renderer.ts";
import { createGithub, type Fetch } from "./github.ts";
import { parseRepoPolicyYaml } from "./repo-policy.ts";

const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();
const config = { appId: "123", privateKey: key };
const run: Run = {
  id: "a",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 2,
  command: "describe",
  requestedHead: "head",
  headSha: "head",
  actor: null,
  question: null,
  dedupeKey: "d",
  status: "running",
  output: null,
  attempts: 1,
};
const marker = "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->";
const output: GeneratedOutput = {
  body: "Proposed description body",
  findings: [],
  partial: false,
  usage: null,
};

function pr(body = "Human prose") {
  return {
    number: 2,
    head: { sha: "head", repo: { id: 10 } },
    base: { sha: "base", repo: { id: 10 } },
    title: "Change",
    body,
    state: "open",
    draft: false,
    changed_files: 1,
  };
}

function setup(handler: (url: string, init: RequestInit) => unknown) {
  const fetcher = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const rawUrl = String(url);
    const path = rawUrl.slice("https://api.github.com".length);
    let value: unknown;
    if (path === "/app") value = { id: 123, slug: "fixture-agent" };
    else if (path.endsWith("/access_tokens"))
      value = {
        token: "installation-fixture-token",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
    else value = handler(path, init);
    return value instanceof Response
      ? value
      : new Response(JSON.stringify(value), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
  });
  return { gateway: createGithub(config, fetcher as Fetch), fetcher };
}

test("policy parses comment_mode and describe_mode and renders stable slot markers", () => {
  const policy = parseRepoPolicyYaml("comment_mode: append\ndescribe_mode: fenced_pr_body\n");
  expect(policy.commentMode).toBe("append");
  expect(policy.describeMode).toBe("fenced_pr_body");
  const rendered = renderPrComment({
    run,
    output,
    headSha: "head",
    marker,
    files: [],
  });
  expect(rendered.startsWith("<!-- strivon:slot:describe -->")).toBe(true);
  const reviewRendered = renderPrComment({
    run: { ...run, command: "review" },
    output: { ...output, body: "Review summary" },
    headSha: "head",
    marker,
    files: [],
  });
  expect(reviewRendered.startsWith("<!-- strivon:slot:summary -->")).toBe(true);
});

test("sticky describe updates the prior bot slot comment in place via PATCH", async () => {
  const { gateway, fetcher } = setup((path, init) => {
    if (path === "/repos/acme/repo/pulls/2") return pr();
    if (path.includes("/issues/2/comments?") && init.method !== "PATCH") {
      return [
        {
          id: 77,
          body: "old proposal\n<!-- strivon:slot:describe -->",
          user: { login: "fixture-agent[bot]" },
        },
      ];
    }
    if (path === "/repos/acme/repo/issues/comments/77" && init.method === "PATCH") {
      return { id: 77 };
    }
    return { id: 999 };
  });
  const id = await gateway.publish(run, output, marker, AbortSignal.timeout(1000));
  expect(id).toBe("77");
  const patch = fetcher.mock.calls.find(
    ([url, init]) => String(url).endsWith("/issues/comments/77") && init?.method === "PATCH",
  );
  expect(patch).toBeDefined();
  const body = JSON.parse(String(patch?.[1]?.body)).body as string;
  expect(body).toContain("<!-- strivon:slot:describe -->");
  expect(body).toContain(marker);
  expect(body).toContain("Proposed description body");
  expect(
    fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith("/issues/2/comments") && init?.method === "POST",
    ),
  ).toBe(false);
});

test("append mode posts a new comment instead of patching the slot comment", async () => {
  const { gateway, fetcher } = setup((path) => {
    if (path === "/repos/acme/repo/pulls/2") return pr();
    if (path.includes("/issues/2/comments?") && !path.includes("/comments/")) {
      return [
        {
          id: 77,
          body: "old <!-- strivon:slot:describe -->",
          user: { login: "fixture-agent[bot]" },
        },
      ];
    }
    if (path === "/repos/acme/repo/issues/2/comments") return { id: 78 };
    return { id: 999 };
  });
  const id = await gateway.publish(
    run,
    { ...output, renderOptions: { commentMode: "append" } },
    marker,
    AbortSignal.timeout(1000),
  );
  expect(id).toBe("78");
  expect(
    fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith("/issues/2/comments") && init?.method === "POST",
    ),
  ).toBe(true);
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
});

test("fenced_pr_body updates only the marked section and reconcile treats body marker as unknown", async () => {
  const startTag = "<!-- strivon:describe:start -->";
  const endTag = "<!-- strivon:describe:end -->";
  const originalBody = `Human intro\n\n${startTag}\nold generated block\n${endTag}\n\nHuman outro`;
  let currentBody = originalBody;
  const { gateway, fetcher } = setup((path, init) => {
    if (path === "/repos/acme/repo/pulls/2" && init.method === "PATCH") {
      currentBody = JSON.parse(String(init.body)).body as string;
      return { id: 2 };
    }
    if (path === "/repos/acme/repo/pulls/2") return pr(currentBody);
    if (path.startsWith("/repos/acme/repo/issues/2/comments")) return [];
    return pr(currentBody);
  });
  const id = await gateway.publish(
    run,
    { ...output, renderOptions: { describeMode: "fenced_pr_body" } },
    marker,
    AbortSignal.timeout(1000),
  );
  expect(id).toBe("2");
  const patch = fetcher.mock.calls.find(
    ([url, init]) => String(url).endsWith("/pulls/2") && init?.method === "PATCH",
  );
  const nextBody = JSON.parse(String(patch?.[1]?.body)).body as string;
  expect(nextBody).toContain("Human intro");
  expect(nextBody).toContain("Human outro");
  expect(nextBody).toContain(startTag);
  expect(nextBody).toContain(endTag);
  expect(nextBody).toContain("Proposed description body");
  expect(nextBody).toContain(marker);
  expect(nextBody).not.toContain("old generated block");
  expect(nextBody.startsWith("Human intro")).toBe(true);
  expect(nextBody.endsWith("Human outro")).toBe(true);

  const reconciled = await gateway.reconcile(run, marker, AbortSignal.timeout(1000));
  expect(reconciled).toEqual({ kind: "unknown" });
});
