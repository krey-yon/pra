import { AppError } from "../errors/app-error.ts";
import { resolveGithubApiOrigin } from "./api-origin.ts";
import { mintGithubAppJwt } from "./auth/github-app-jwt.ts";
import type { RepoIndexSource } from "../runtime/repo-index.ts";

export type GithubRepoIndexConfig = {
  appId: string;
  privateKey: string;
  installationId: number;
  apiOrigin?: string;
  fetcher?: typeof fetch;
};

/** Minimal GitHub REST adapter used by the background repository indexing job. */
export function createGithubRepoIndexSource(
  config: GithubRepoIndexConfig,
  repo: { owner: string; name: string },
): RepoIndexSource {
  const fetcher = config.fetcher ?? globalThis.fetch;
  const apiOrigin = config.apiOrigin
    ? resolveGithubApiOrigin({ GITHUB_API_URL: config.apiOrigin })
    : resolveGithubApiOrigin();
  let cachedToken: { value: string; expires: number } | null = null;

  async function token(signal?: AbortSignal): Promise<string> {
    if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
    let jwt: string;
    try {
      jwt = mintGithubAppJwt(config.appId, config.privateKey, Math.floor(Date.now() / 1000));
    } catch {
      throw new AppError("scm_auth", "invalid GitHub App signing configuration");
    }
    const response = await fetcher(
      `${apiOrigin}/app/installations/${config.installationId}/access_tokens`,
      {
        method: "POST",
        redirect: "error",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
          : AbortSignal.timeout(15_000),
        headers: {
          authorization: `Bearer ${jwt}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "x-github-api-version": "2022-11-28",
        },
        body: JSON.stringify({ repositories: [repo.name] }),
      },
    );
    if (response.status === 401) throw new AppError("scm_auth", "GitHub authentication failed");
    if (!response.ok) throw new AppError("scm_request_failed", "GitHub request failed");
    const raw = (await response.json()) as { token?: unknown; expires_at?: unknown };
    if (typeof raw.token !== "string")
      throw new AppError("scm_request_failed", "GitHub request failed");
    const expires = typeof raw.expires_at === "string" ? Date.parse(raw.expires_at) : NaN;
    cachedToken = {
      value: raw.token,
      expires: Number.isFinite(expires) ? expires : Date.now() + 3_600_000,
    };
    return raw.token;
  }

  async function request(
    path: string,
    method = "GET",
    signal?: AbortSignal,
    allow404 = false,
  ): Promise<unknown> {
    const auth = await token(signal);
    const response = await fetcher(`${apiOrigin}${path}`, {
      method,
      redirect: "error",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
        : AbortSignal.timeout(15_000),
      headers: {
        authorization: `Bearer ${auth}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
    });
    if (response.status === 404 && allow404) return null;
    if (response.status === 401) throw new AppError("scm_auth", "GitHub authentication failed");
    if (response.status === 403) throw new AppError("scm_permission", "GitHub permission denied");
    if (!response.ok) throw new AppError("scm_request_failed", "GitHub request failed");
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > 4_000_000)
      throw new AppError("scm_request_failed", "GitHub request failed");
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AppError("scm_request_failed", "GitHub request failed");
    }
  }

  const repoPath = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;

  return {
    async headSha(branch, signal) {
      const raw = (await request(
        `${repoPath}/commits/${encodeURIComponent(branch)}`,
        "GET",
        signal,
      )) as { sha?: unknown };
      if (typeof raw?.sha !== "string" || !raw.sha) {
        throw new AppError("scm_request_failed", "GitHub request failed");
      }
      return raw.sha;
    },
    async tree(sha, signal) {
      const raw = (await request(
        `${repoPath}/git/trees/${encodeURIComponent(sha)}?recursive=1`,
        "GET",
        signal,
      )) as { tree?: unknown };
      const entries = Array.isArray(raw?.tree) ? raw.tree : [];
      const out: { path: string; type: string; sha?: string }[] = [];
      for (const entry of entries.slice(0, 20_000)) {
        if (!entry || typeof entry !== "object") continue;
        const item = entry as Record<string, unknown>;
        if (typeof item.path !== "string" || typeof item.type !== "string") continue;
        out.push({
          path: item.path,
          type: item.type,
          ...(typeof item.sha === "string" ? { sha: item.sha } : {}),
        });
      }
      return out;
    },
    async readFile(path, sha, signal) {
      const raw = (await request(
        `${repoPath}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(sha)}`,
        "GET",
        signal,
        true,
      )) as Record<string, unknown> | null;
      if (
        !raw ||
        raw.type !== "file" ||
        raw.encoding !== "base64" ||
        typeof raw.content !== "string"
      ) {
        return null;
      }
      if (typeof raw.size === "number" && raw.size > 1_500_000) return null;
      const decoded = Buffer.from(raw.content, "base64");
      if (decoded.length > 1_500_000 || decoded.includes(0)) return null;
      return decoded.toString("utf8");
    },
    async compare(base, head, signal) {
      const raw = (await request(
        `${repoPath}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
        "GET",
        signal,
      )) as { status?: unknown; files?: unknown };
      const rawFiles = Array.isArray(raw?.files) ? raw.files : [];
      const files: { filename: string; status?: string }[] = [];
      for (const entry of rawFiles) {
        if (!entry || typeof entry !== "object") continue;
        const file = entry as Record<string, unknown>;
        if (typeof file.filename !== "string") continue;
        files.push({
          filename: file.filename,
          ...(typeof file.status === "string" ? { status: file.status } : {}),
        });
      }
      return {
        status: typeof raw?.status === "string" ? raw.status : "diverged",
        files,
      };
    },
  };
}
