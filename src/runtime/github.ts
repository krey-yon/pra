import { AppError } from "../errors/app-error.ts";
import { mintGithubAppJwt } from "../github/auth/github-app-jwt.ts";
import { PublicationNotSent } from "../execution/publication-error.ts";
import type { Reconciliation, Run, ScmGateway, Snapshot } from "../execution/contracts.ts";

export type GithubConfig = { appId: string; privateKey: string };
export type Fetch = typeof globalThis.fetch;
const origin = "https://api.github.com";
const maxResponseBytes = 2_097_152;
export function createGithub(config: GithubConfig, request: Fetch = globalThis.fetch): ScmGateway {
  const tokens = new Map<string, { token: string; expires: number }>();
  let botLogin: string | undefined;
  async function json(
    path: string,
    method: string,
    token: string,
    signal: AbortSignal,
    body?: unknown,
    allow404 = false,
  ): Promise<unknown> {
    try {
      const response = await request(origin + path, {
        method,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "x-github-api-version": "2022-11-28",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status === 404 && allow404) return null;
      if (response.status === 401) throw new AppError("scm_auth", "GitHub authentication failed");
      if (response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0")
        throw new AppError("scm_rate_limit", "GitHub request rate limited");
      if (response.status === 403) throw new AppError("scm_permission", "GitHub permission denied");
      if (!response.ok) throw new AppError("scm_request_failed", "GitHub request failed");
      const reader = response.body?.getReader();
      if (!reader) throw malformed();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > maxResponseBytes) {
            await reader.cancel();
            throw malformed();
          }
          chunks.push(part.value);
        }
      } finally {
        reader.releaseLock();
      }
      try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw malformed();
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("scm_request_failed", "GitHub request failed");
    }
  }
  async function token(run: Run, signal: AbortSignal): Promise<string> {
    checkRun(run);
    const cacheKey = `${run.installationId}:${run.owner}/${run.repository}`;
    const old = tokens.get(cacheKey);
    if (old && old.expires > Date.now() + 60_000) return old.token;
    let jwt: string;
    try {
      jwt = mintGithubAppJwt(config.appId, config.privateKey, Math.floor(Date.now() / 1000));
    } catch {
      throw new AppError("scm_auth", "invalid GitHub App signing configuration");
    }
    if (!botLogin) {
      const app = record(await json("/app", "GET", jwt, signal));
      if (String(integer(app.id)) !== config.appId)
        throw new AppError("scm_auth", "GitHub App identity mismatch");
      const slug = string(app.slug);
      if (!/^[a-zA-Z0-9_-]+$/.test(slug)) throw malformed();
      botLogin = `${slug}[bot]`;
    }
    const raw = record(
      await json(`/app/installations/${run.installationId}/access_tokens`, "POST", jwt, signal, {
        repositories: [run.repository],
      }),
    );
    const value = string(raw.token),
      expires = Date.parse(string(raw.expires_at));
    if (!Number.isFinite(expires) || expires <= Date.now()) throw malformed();
    tokens.set(cacheKey, { token: value, expires });
    return value;
  }
  async function api(
    run: Run,
    path: string,
    signal: AbortSignal,
    method = "GET",
    body?: unknown,
    allow404 = false,
  ) {
    return json(path, method, await token(run, signal), signal, body, allow404);
  }
  function base(run: Run): string {
    checkRun(run);
    return `/repos/${encodeURIComponent(run.owner)}/${encodeURIComponent(run.repository)}`;
  }
  async function pr(run: Run, signal: AbortSignal) {
    return readPR(await api(run, `${base(run)}/pulls/${run.prNumber}`, signal));
  }
  async function guard(run: Run, signal: AbortSignal) {
    const current = await pr(run, signal);
    if (
      !run.headSha ||
      current.headSha !== run.headSha ||
      current.state !== "open" ||
      current.isFork ||
      current.draft
    )
      throw new AppError("scm_stale_head", "PR is no longer eligible for publication");
    return current;
  }
  return {
    async snapshot(run, signal) {
      const current = await pr(run, signal);
      // Fetch only from the target installation. Fork state is verified before model use by the application.
      const rawFiles = await api(
        run,
        `${base(run)}/pulls/${run.prNumber}/files?per_page=100&page=1`,
        signal,
      );
      if (!Array.isArray(rawFiles)) throw malformed();
      let partial = current.changedFiles > rawFiles.length || rawFiles.length >= 100;
      const files: Snapshot["files"] = [];
      let bytes = 0;
      for (const raw of rawFiles) {
        const f = record(raw),
          path = string(f.filename);
        if (!safePath(path)) throw malformed();
        if (
          typeof f.patch !== "string" ||
          f.patch.length > 25_000 ||
          bytes + f.patch.length > 180_000
        ) {
          partial = true;
          continue;
        }
        bytes += f.patch.length;
        files.push({ path, patch: f.patch, changedLines: addedLines(f.patch) });
      }
      let trustedInstructions = "";
      for (const path of ["AGENTS.md", "CLAUDE.md"]) {
        const raw = await api(
          run,
          `${base(run)}/contents/${path}?ref=${encodeURIComponent(current.baseSha)}`,
          signal,
          "GET",
          undefined,
          true,
        );
        if (raw === null) continue;
        const file = record(raw);
        if (
          file.type !== "file" ||
          file.encoding !== "base64" ||
          typeof file.content !== "string" ||
          typeof file.size !== "number" ||
          file.size > 8_000
        ) {
          partial = true;
          continue;
        }
        const text = Buffer.from(file.content, "base64").toString("utf8");
        if (Buffer.byteLength(text, "utf8") > 8_000) {
          partial = true;
          continue;
        }
        trustedInstructions += `\n${path} at ${current.baseSha}:\n${text}`;
      }
      const after = await pr(run, signal);
      if (after.headSha !== current.headSha || after.baseSha !== current.baseSha)
        throw new AppError("scm_stale_head", "PR changed during context retrieval");
      return { ...current, files, partial, trustedInstructions };
    },
    async canExecute(run, signal) {
      if (run.actor === null) return true;
      const raw = record(
        await api(
          run,
          `${base(run)}/collaborators/${encodeURIComponent(run.actor)}/permission`,
          signal,
        ),
      );
      return ["admin", "maintain", "write"].includes(String(raw.permission));
    },
    async currentHead(run, signal) {
      const current = await pr(run, signal);
      return {
        headSha: current.headSha,
        open: current.state === "open" && !current.draft,
        isFork: current.isFork,
      };
    },
    async publish(run, output, marker, signal) {
      let prepared: { path: string; token: string; body: unknown };
      try {
        signal.throwIfAborted();
        if (!/^<!-- strivon:run:[a-f0-9-]{36} -->$/.test(marker))
          throw new AppError("invalid_publication", "invalid publication marker");
        const current = await guard(run, signal);
        if (run.actor !== null) {
          const permission = record(
            await api(
              run,
              `${base(run)}/collaborators/${encodeURIComponent(run.actor)}/permission`,
              signal,
            ),
          );
          if (!["admin", "maintain", "write"].includes(String(permission.permission)))
            throw new AppError("scm_permission", "GitHub permission denied");
        }
        const body =
          run.command === "describe"
            ? `## Proposed PR description\n\n${output.body}\n\nReviewed commit: \`${current.headSha}\`\n\n${marker}`
            : `${output.body}\n\n${marker}`;
        prepared =
          run.command === "review"
            ? {
                path: `${base(run)}/pulls/${run.prNumber}/reviews`,
                token: await token(run, signal),
                body: {
                  commit_id: current.headSha,
                  body,
                  event: "COMMENT",
                  comments: output.findings.map((f) => ({
                    path: f.path,
                    line: f.line,
                    side: "RIGHT",
                    body: `**${f.severity}** — ${f.body}`,
                  })),
                },
              }
            : {
                path: `${base(run)}/issues/${run.prNumber}/comments`,
                token: await token(run, signal),
                body: { body },
              };
        signal.throwIfAborted();
      } catch (error) {
        // Only guards/read/auth preparation are covered. No publication request has begun.
        throw new PublicationNotSent(
          error instanceof AppError ? error.code : "publication_preflight_failed",
        );
      }
      // Once the mutation starts, every transport/response failure is potentially issued.
      // The orchestrator must reconcile, never infer safe resend from HTTP error text.
      const raw = record(await json(prepared.path, "POST", prepared.token, signal, prepared.body));
      return String(integer(raw.id));
    },
    async reconcile(run, marker, signal): Promise<Reconciliation> {
      const resource =
        run.command === "review"
          ? `pulls/${run.prNumber}/reviews`
          : `issues/${run.prNumber}/comments`;
      for (let page = 1; page <= 10; page++) {
        const entries = await api(
          run,
          `${base(run)}/${resource}?per_page=100&page=${page}`,
          signal,
        );
        if (!Array.isArray(entries)) throw malformed();
        for (const entry of entries) {
          const item = record(entry);
          if (
            typeof item.user === "object" &&
            item.user !== null &&
            "login" in item.user &&
            item.user.login === botLogin &&
            typeof item.body === "string" &&
            item.body.includes(marker)
          )
            return { kind: "found", externalId: String(integer(item.id)) };
        }
        if (entries.length < 100) return { kind: "absent" };
      }
      return { kind: "unknown" };
    },
  };
}
function readPR(raw: unknown) {
  const p = record(raw),
    head = record(p.head),
    base = record(p.base),
    hr = record(head.repo),
    br = record(base.repo);
  const headId = integer(hr.id),
    baseId = integer(br.id);
  if (p.state !== "open" && p.state !== "closed") throw malformed();
  return {
    headSha: string(head.sha),
    baseSha: string(base.sha),
    title: string(p.title),
    body: p.body === null ? "" : string(p.body, true),
    state: p.state as "open" | "closed",
    isFork: headId !== baseId,
    draft: p.draft === true,
    changedFiles: integer(p.changed_files, true),
  };
}
function checkRun(run: Run): void {
  if (
    run.sourceHost !== "github.com" ||
    !Number.isSafeInteger(run.installationId) ||
    run.installationId <= 0 ||
    !Number.isSafeInteger(run.prNumber) ||
    run.prNumber <= 0 ||
    [".", ".."].includes(run.owner) ||
    [".", ".."].includes(run.repository) ||
    !/^[A-Za-z0-9_.-]+$/.test(run.owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(run.repository)
  )
    throw new AppError("scm_config", "invalid GitHub run target");
}
function safePath(value: string): boolean {
  return (
    value.length <= 1000 &&
    !value.startsWith("/") &&
    !value.split("/").includes("..") &&
    ![...value].some((c) => c.charCodeAt(0) <= 31 || c === "\\")
  );
}
export function addedLines(patch: string): number[] {
  const lines: number[] = [];
  let line: number | undefined;
  for (const text of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (line === undefined || text.startsWith("\\")) continue;
    if (text.startsWith("+")) {
      lines.push(line);
      line++;
    } else if (!text.startsWith("-")) line++;
  }
  return lines;
}
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw malformed();
  return value as Record<string, unknown>;
}
function string(value: unknown, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value)) throw malformed();
  return value;
}
function integer(value: unknown, zero = false): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (zero ? 0 : 1))
    throw malformed();
  return value;
}
function malformed(): AppError {
  return new AppError("scm_response_invalid", "GitHub returned an invalid response");
}
