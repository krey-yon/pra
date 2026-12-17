import { Tab, TabList } from "@astryxdesign/core/TabList";
import { AuditLog, InviteForm } from "./Team.tsx";
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Check, Copy, File, Folder, RefreshCw, Search, X } from "lucide-react";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Divider } from "@astryxdesign/core/Divider";
import { Drawer } from "@astryxdesign/core/Drawer";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Table, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, copyToClipboard, fmtDateTime, safeGithubUrl } from "../api.ts";
import {
  AsyncPageState,
  PageHeader,
  ResponsiveTable,
  StatusToken,
  KeyValueRow,
  useIsNarrowViewport,
} from "../components/ConsoleLayout.tsx";
import { eventPresentation, filterActivity } from "../activity.ts";
import { SelectorField } from "../components/FormPrimitives.tsx";
import {
  DisplayLimitPopover,
  ReviewRunDrawer,
  ReviewRunsTable,
} from "../components/ReviewRunWidgets.tsx";
import type {
  ActivityEvent,
  ConsoleRoute,
  FindingItem,
  RepoTreeResponse,
  RepositoryItem,
  ReviewRun,
} from "../types.ts";

interface RepoRow extends Record<string, unknown> {
  id: string;
  repo: RepositoryItem;
}

export function RepositoriesScreen({
  onNavigate,
}: {
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [repositories, setRepositories] = useState<RepositoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [repoQuery, setRepoQuery] = useState(
    () => new URLSearchParams(window.location.search).get("repositories-q") || "",
  );
  const [browsingRepo, setBrowsingRepo] = useState<RepositoryItem | null>(null);
  const [treeData, setTreeData] = useState<RepoTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void apiFetch<{ repositories: RepositoryItem[] }>("/api/repositories")
      .then((res) => {
        if (!cancelled) setRepositories(Array.isArray(res.repositories) ? res.repositories : []);
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : "Could not load repositories.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (repoQuery) params.set("repositories-q", repoQuery);
    else params.delete("repositories-q");
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`,
    );
  }, [repoQuery]);

  async function openTree(repo: RepositoryItem, path: string) {
    setBrowsingRepo(repo);
    setTreeLoading(true);
    setTreeError("");
    try {
      const data = await apiFetch<RepoTreeResponse>(
        `/api/repositories/${encodeURIComponent(repo.githubId)}/tree?path=${encodeURIComponent(path)}`,
      );
      setTreeData(data);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : "Could not read repository contents.");
    } finally {
      setTreeLoading(false);
    }
  }

  const matchingRepos = repositories.filter((repo) =>
    `${repo.owner}/${repo.name} ${repo.description}`
      .toLowerCase()
      .includes(repoQuery.trim().toLowerCase()),
  );
  const rows: RepoRow[] = matchingRepos.map((repo) => ({ id: repo.githubId, repo }));
  const columns: TableColumn<RepoRow>[] = [
    {
      key: "name",
      header: "Repository",
      width: proportional(2.5),
      renderCell: ({ repo }) => (
        <VStack gap={0.5} hAlign="start">
          <Link
            color="primary"
            weight="semibold"
            isStandalone
            onClick={() => void openTree(repo, "")}
          >
            {repo.owner}/{repo.name}
          </Link>
          <Text size="sm" color="secondary" maxLines={1}>
            {repo.description || "No description"}
          </Text>
        </VStack>
      ),
    },
    {
      key: "visibility",
      header: "Visibility",
      width: proportional(0.9),
      renderCell: ({ repo }) => <Token label={repo.private ? "Private" : "Public"} size="sm" />,
    },
    {
      key: "branch",
      header: "Branch",
      width: proportional(1.0),
      renderCell: ({ repo }) => (
        <Text type="code" size="sm">
          {repo.defaultBranch}
        </Text>
      ),
    },
    {
      key: "status",
      header: "Reviews",
      width: proportional(1.0),
      renderCell: ({ repo }) => (
        <StatusToken
          value={repo.enabled ? "enabled" : "disabled"}
          label={repo.enabled ? "enabled" : "disabled"}
          size="sm"
        />
      ),
    },
    {
      key: "link",
      header: "GitHub",
      width: proportional(0.8),
      renderCell: ({ repo }) => {
        const href = safeGithubUrl(repo.url);
        return href ? (
          <Link href={href} target="_blank" rel="noopener noreferrer">
            Open ↗
          </Link>
        ) : (
          <Text color="secondary">—</Text>
        );
      },
    },
  ];

  if (loading || error) {
    return (
      <AsyncPageState
        loading={loading}
        error={error}
        onRetry={() => setRetry((value) => value + 1)}
        errorTitle="Couldn’t load repositories"
        loadingLabel="Loading repositories…"
      />
    );
  }

  return (
    <VStack gap={5}>
      <PageHeader
        title="Repositories"
        description="Your connected codebases and their review coverage."
        actions={
          <Button
            id="manage-repositories"
            variant="secondary"
            size="sm"
            label="Manage selection"
            onClick={() => onNavigate("settings")}
          />
        }
      />

      <HStack hAlign="between" vAlign="end" wrap="wrap" gap={3}>
        <TextInput
          id="repository-query"
          label="Search repositories"
          type="search"
          value={repoQuery}
          onChange={setRepoQuery}
          placeholder="Name, owner or description"
          size="sm"
        />
        <Text size="sm" color="secondary" role="status">
          {matchingRepos.length} of {repositories.length} repositories ·{" "}
          {repositories.filter((repo) => repo.enabled).length} enabled
        </Text>
      </HStack>
      <VStack className="strivon-data-section">
        {rows.length ? (
          <ResponsiveTable label="Installed repositories">
            <Table
              data={rows}
              columns={columns}
              idKey="id"
              aria-label="Installed repositories"
              density="compact"
              hasHover
            />
          </ResponsiveTable>
        ) : (
          <EmptyState
            title={repoQuery ? "No matching repositories" : "No repositories connected"}
            description={
              repoQuery
                ? "Try a different name, owner, or keyword."
                : "Connect your GitHub App in Settings to discover repositories."
            }
            actions={
              <Button
                label={repoQuery ? "Clear search" : "Connect GitHub"}
                variant="secondary"
                size="sm"
                onClick={() => (repoQuery ? setRepoQuery("") : onNavigate("settings"))}
              />
            }
            isCompact
          />
        )}
      </VStack>

      <Drawer
        isOpen={browsingRepo !== null}
        onOpenChange={(open) => {
          if (!open) setBrowsingRepo(null);
        }}
        label={browsingRepo ? `${browsingRepo.owner}/${browsingRepo.name}` : "Repository browser"}
        side="end"
        width="min(36rem, 100vw)"
        padding={5}
      >
        {browsingRepo ? (
          <VStack gap={4} id="code-browser">
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Heading level={2}>
                  {browsingRepo.owner}/{browsingRepo.name}
                </Heading>
                <Token label={browsingRepo.defaultBranch} size="sm" />
              </HStack>
              {treeData?.path ? (
                <Button
                  id="parent-directory"
                  variant="secondary"
                  size="sm"
                  label="Parent directory"
                  icon={<ArrowUp size={14} aria-hidden="true" />}
                  onClick={() =>
                    void openTree(browsingRepo, treeData.path.split("/").slice(0, -1).join("/"))
                  }
                />
              ) : null}
            </HStack>

            <Code>/{treeData?.path || ""}</Code>

            <Divider />

            {treeLoading ? (
              <AsyncPageState loading error="" loadingLabel="Loading repository code…" />
            ) : treeError ? (
              <Banner status="error" title={treeError} />
            ) : treeData?.kind === "file" ? (
              <CodeBlock
                code={treeData.content || ""}
                title={treeData.path || "File"}
                hasLineNumbers
                hasCopyButton
                maxHeight={420}
              />
            ) : treeData?.entries?.length ? (
              <VStack gap={0} className="strivon-row-list">
                {treeData.entries.map((entry) => (
                  <Button
                    key={entry.path}
                    variant="ghost"
                    size="sm"
                    label={entry.name}
                    icon={
                      entry.kind === "directory" ? (
                        <Folder size={15} aria-hidden="true" />
                      ) : (
                        <File size={15} aria-hidden="true" />
                      )
                    }
                    onClick={() => void openTree(browsingRepo, entry.path)}
                  />
                ))}
              </VStack>
            ) : (
              <EmptyState title="Empty directory" isCompact />
            )}

            <Text size="sm" color="secondary">
              Read-only view via your GitHub App. No repository code is executed.
            </Text>
          </VStack>
        ) : null}
      </Drawer>
    </VStack>
  );
}

export function ReviewsScreen({
  onNavigate,
}: {
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [reviews, setReviews] = useState<ReviewRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const initialParams = new URLSearchParams(window.location.search);
  const [query, setQuery] = useState(initialParams.get("reviews-q") || "");
  const [repoFilter, setRepoFilter] = useState(initialParams.get("reviews-repo") || "");
  const [statusFilter, setStatusFilter] = useState(initialParams.get("reviews-status") || "");
  const [maxRows, setMaxRows] = useState(50);
  const [inspectRun, setInspectRun] = useState<ReviewRun | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void apiFetch<{ reviews: ReviewRun[] }>("/api/reviews")
      .then((res) => {
        if (!cancelled) setReviews(Array.isArray(res.reviews) ? res.reviews : []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load reviews.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    for (const [k, v] of [
      ["reviews-q", query],
      ["reviews-repo", repoFilter],
      ["reviews-status", statusFilter],
    ] as const) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${params.size ? `?${params.toString()}` : ""}${window.location.hash}`,
    );
  }, [query, repoFilter, statusFilter]);

  const repos = [...new Set(reviews.map((r) => `${r.owner}/${r.repository}`))].sort();
  const statuses = [...new Set(reviews.map((r) => r.status))].sort();

  const qLower = query.trim().toLowerCase();
  const filtered = reviews.filter(
    (r) =>
      (!repoFilter || repoFilter === `${r.owner}/${r.repository}`) &&
      (!statusFilter || statusFilter === r.status) &&
      (!qLower ||
        [r.owner, r.repository, r.prNumber, r.command, r.headSha]
          .join(" ")
          .toLowerCase()
          .includes(qLower)),
  );
  const visible = filtered.slice(0, maxRows);

  useEffect(() => {
    const el = document.getElementById("list-query") as HTMLInputElement | null;
    if (!el) return;
    const onNativeInput = () => setQuery(el.value);
    el.addEventListener("input", onNativeInput);
    return () => el.removeEventListener("input", onNativeInput);
  }, [loading]);

  if (loading || error) {
    return (
      <AsyncPageState
        loading={loading}
        error={error}
        onRetry={() => setRetry((value) => value + 1)}
        errorTitle="Couldn’t load reviews"
        loadingLabel="Loading reviews…"
      />
    );
  }

  return (
    <VStack gap={5}>
      <PageHeader
        title="Reviews"
        description="Track progress and inspect review runs from the last 30 days."
        actions={
          <DisplayLimitPopover
            visibleCount={visible.length}
            maxRows={maxRows}
            onChangeMaxRows={setMaxRows}
            onResetFilters={() => {
              setQuery("");
              setRepoFilter("");
              setStatusFilter("");
              setMaxRows(50);
            }}
          />
        }
      />

      <Grid
        columns={{ minWidth: 180, max: 3, repeat: "fit" }}
        gap={3}
        className="strivon-filter-bar"
      >
        <TextInput
          id="list-query"
          type="search"
          label="Search"
          value={query}
          onChange={setQuery}
          placeholder="Repository, PR or keyword…"
          size="sm"
        />
        <SelectorField
          id="list-repo"
          label="Repository"
          value={repoFilter}
          onChange={setRepoFilter}
          hasSearch={repos.length > 5}
          hasClear
          placeholder="All repositories"
          size="sm"
          options={[
            { value: "", label: "All repositories" },
            ...repos.map((r) => ({ value: r, label: r })),
          ]}
        />
        <SelectorField
          id="list-status"
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
          hasClear
          placeholder="All statuses"
          size="sm"
          options={[
            { value: "", label: "All statuses" },
            ...statuses.map((s) => ({ value: s, label: s.replaceAll("_", " ") })),
          ]}
        />
      </Grid>

      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <Text id="result-count" size="sm" color="secondary" role="status" hasTabularNumbers>
          {visible.length} of {filtered.length} matching reviews ({reviews.length} loaded)
        </Text>
        {query || repoFilter || statusFilter ? (
          <Button
            variant="ghost"
            size="sm"
            label="Clear filters"
            icon={<X size={14} aria-hidden="true" />}
            onClick={() => {
              setQuery("");
              setRepoFilter("");
              setStatusFilter("");
              setMaxRows(50);
            }}
          />
        ) : null}
      </HStack>

      <VStack className="strivon-data-section" id="filtered-results">
        {visible.length ? (
          <ReviewRunsTable
            runs={visible}
            label="Pull request review runs"
            onSelectRun={setInspectRun}
          />
        ) : reviews.length ? (
          <EmptyState
            title="No matching results"
            description="Try a different keyword or clear your filters."
            actions={
              <Button
                label="Clear filters"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setRepoFilter("");
                  setStatusFilter("");
                  setMaxRows(50);
                }}
              />
            }
            isCompact
          />
        ) : (
          <EmptyState
            title="Your first review starts with a pull request"
            description="Open a pull request in an enabled repository or comment /review."
            actions={
              <Button
                variant="secondary"
                size="sm"
                label="View repositories"
                onClick={() => onNavigate("repositories")}
              />
            }
            isCompact
          />
        )}
      </VStack>

      <ReviewRunDrawer run={inspectRun} onClose={() => setInspectRun(null)} />
    </VStack>
  );
}

interface FindingRow extends Record<string, unknown> {
  id: string;
  finding: FindingItem;
}

export function FindingsScreen({
  onNavigate,
}: {
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [findings, setFindings] = useState<FindingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const initialParams = new URLSearchParams(window.location.search);
  const [query, setQuery] = useState(initialParams.get("findings-q") || "");
  const [repoFilter, setRepoFilter] = useState(initialParams.get("findings-repo") || "");
  const [statusFilter, setStatusFilter] = useState(initialParams.get("findings-status") || "");
  const [maxRows, setMaxRows] = useState(50);
  const [inspectFinding, setInspectFinding] = useState<FindingItem | null>(null);
  const [copiedLoc, setCopiedLoc] = useState(false);
  const [copyError, setCopyError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void apiFetch<{ findings: FindingItem[] }>("/api/findings")
      .then((res) => {
        if (!cancelled) setFindings(Array.isArray(res.findings) ? res.findings : []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load findings.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    for (const [k, v] of [
      ["findings-q", query],
      ["findings-repo", repoFilter],
      ["findings-status", statusFilter],
    ] as const) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${params.size ? `?${params.toString()}` : ""}${window.location.hash}`,
    );
  }, [query, repoFilter, statusFilter]);

  const repos = [...new Set(findings.map((f) => `${f.owner}/${f.repository}`))].sort();
  const qLower = query.trim().toLowerCase();
  const filtered = findings.filter(
    (f) =>
      (!repoFilter || repoFilter === `${f.owner}/${f.repository}`) &&
      (!statusFilter || statusFilter === f.severity) &&
      (!qLower ||
        [f.owner, f.repository, f.prNumber, f.path, f.body, f.headSha]
          .join(" ")
          .toLowerCase()
          .includes(qLower)),
  );
  const visible = filtered.slice(0, maxRows);

  const rows: FindingRow[] = visible.map((finding) => ({ id: finding.id, finding }));
  const columns: TableColumn<FindingRow>[] = [
    {
      key: "severity",
      header: "Severity",
      width: proportional(0.85),
      renderCell: ({ finding }) => (
        <StatusToken value={finding.severity} label={finding.severity} size="sm" />
      ),
    },
    {
      key: "finding",
      header: "Finding",
      width: proportional(2.75),
      renderCell: ({ finding }) => (
        <VStack gap={0.5} hAlign="start">
          <Link
            color="primary"
            weight="semibold"
            isStandalone
            onClick={() => {
              setCopiedLoc(false);
              setCopyError("");
              setInspectFinding(finding);
            }}
          >
            {finding.path}:{finding.line}
          </Link>
          <Text size="sm" color="secondary" maxLines={2}>
            {finding.body}
          </Text>
        </VStack>
      ),
    },
    {
      key: "pr",
      header: "Repository / PR",
      width: proportional(1.4),
      renderCell: ({ finding }) => {
        const href = safeGithubUrl(finding.githubUrl);
        const label = `${finding.owner}/${finding.repository} #${finding.prNumber}`;
        return href ? (
          <Link href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </Link>
        ) : (
          <Text>{label}</Text>
        );
      },
    },
    {
      key: "published",
      header: "Published",
      width: proportional(1.1),
      renderCell: ({ finding }) => (
        <Text size="sm" color="secondary" hasTabularNumbers>
          {fmtDateTime(finding.publishedAt)}
        </Text>
      ),
    },
  ];

  useEffect(() => {
    const el = document.getElementById("list-query") as HTMLInputElement | null;
    if (!el) return;
    const onNativeInput = () => setQuery(el.value);
    el.addEventListener("input", onNativeInput);
    return () => el.removeEventListener("input", onNativeInput);
  }, [loading]);

  if (loading || error) {
    return (
      <AsyncPageState
        loading={loading}
        error={error}
        onRetry={() => setRetry((value) => value + 1)}
        errorTitle="Couldn’t load findings"
        loadingLabel="Loading findings…"
      />
    );
  }

  return (
    <VStack gap={5}>
      <PageHeader
        title="Findings"
        description="Published inline findings anchored to reviewed hunks. Click a file path to inspect."
        actions={
          <DisplayLimitPopover
            visibleCount={visible.length}
            maxRows={maxRows}
            max={250}
            onChangeMaxRows={setMaxRows}
            onResetFilters={() => {
              setQuery("");
              setRepoFilter("");
              setStatusFilter("");
              setMaxRows(50);
            }}
          />
        }
      />

      <Grid
        columns={{ minWidth: 180, max: 3, repeat: "fit" }}
        gap={3}
        className="strivon-filter-bar"
      >
        <TextInput
          id="list-query"
          type="search"
          label="Search"
          value={query}
          onChange={setQuery}
          placeholder="File path, keyword, or PR…"
          size="sm"
        />
        <SelectorField
          id="list-repo"
          label="Repository"
          value={repoFilter}
          onChange={setRepoFilter}
          hasSearch={repos.length > 5}
          hasClear
          placeholder="All repositories"
          size="sm"
          options={[
            { value: "", label: "All repositories" },
            ...repos.map((r) => ({ value: r, label: r })),
          ]}
        />
        <SelectorField
          id="list-status"
          label="Severity"
          value={statusFilter}
          onChange={setStatusFilter}
          hasClear
          placeholder="All severities"
          size="sm"
          options={[
            { value: "", label: "All severities" },
            { value: "high", label: "high" },
            { value: "medium", label: "medium" },
            { value: "low", label: "low" },
          ]}
        />
      </Grid>

      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        <Text id="result-count" size="sm" color="secondary" role="status" hasTabularNumbers>
          {visible.length} of {filtered.length} matching findings ({findings.length} loaded)
        </Text>
        {query || repoFilter || statusFilter ? (
          <Button
            variant="ghost"
            size="sm"
            label="Clear filters"
            icon={<X size={14} aria-hidden="true" />}
            onClick={() => {
              setQuery("");
              setRepoFilter("");
              setStatusFilter("");
              setMaxRows(50);
            }}
          />
        ) : null}
      </HStack>

      <VStack className="strivon-data-section" id="filtered-results">
        {rows.length ? (
          <ResponsiveTable label="Published review findings">
            <Table
              data={rows}
              columns={columns}
              idKey="id"
              aria-label="Published review findings"
              density="compact"
              hasHover
            />
          </ResponsiveTable>
        ) : findings.length ? (
          <EmptyState
            title="No matching results"
            description="Try a different keyword or clear your filters."
            actions={
              <Button
                label="Clear filters"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setRepoFilter("");
                  setStatusFilter("");
                  setMaxRows(50);
                }}
              />
            }
            isCompact
          />
        ) : (
          <EmptyState
            title="No published findings yet"
            description="Findings appear here after a completed review."
            actions={
              <Button
                variant="secondary"
                size="sm"
                label="View repositories"
                onClick={() => onNavigate("repositories")}
              />
            }
            isCompact
          />
        )}
      </VStack>

      <Drawer
        isOpen={inspectFinding !== null}
        onOpenChange={(open) => {
          if (!open) setInspectFinding(null);
        }}
        label="Finding inspector"
        side="end"
        width="min(32rem, 100vw)"
        padding={5}
      >
        {inspectFinding ? (
          <VStack gap={4}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <StatusToken
                value={inspectFinding.severity}
                label={`${inspectFinding.severity} severity`}
                size="md"
              />
              <Text size="sm" color="secondary" hasTabularNumbers>
                {fmtDateTime(inspectFinding.publishedAt)}
              </Text>
            </HStack>

            <VStack gap={1}>
              <Text type="code" size="sm" weight="semibold">
                {inspectFinding.path}:{inspectFinding.line}
              </Text>
              <Text size="sm" color="secondary">
                {inspectFinding.owner}/{inspectFinding.repository} #{inspectFinding.prNumber}
              </Text>
            </VStack>

            <Divider />

            <Text>{inspectFinding.body}</Text>

            <Divider />

            {copyError ? (
              <Banner status="error" title="Copy failed" description={copyError} />
            ) : null}
            <HStack gap={2} wrap="wrap">
              <Button
                variant="secondary"
                size="sm"
                label={copiedLoc ? "Copied path:line" : "Copy location"}
                onClick={() => {
                  void copyToClipboard(`${inspectFinding.path}:${inspectFinding.line}`)
                    .then(() => setCopiedLoc(true))
                    .catch(() =>
                      setCopyError(
                        "Couldn’t copy the location. Select and copy the file path above.",
                      ),
                    );
                }}
              />
              {safeGithubUrl(inspectFinding.githubUrl) ? (
                <Link
                  href={safeGithubUrl(inspectFinding.githubUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View pull request on GitHub ↗
                </Link>
              ) : null}
            </HStack>
          </VStack>
        ) : null}
      </Drawer>
    </VStack>
  );
}

interface ActivityRow extends Record<string, unknown> {
  id: string;
  event: ActivityEvent;
}

export function ActivityScreen({ canManage }: { canManage: boolean }) {
  const [tab, setTab] = useState("reviews");
  if (!canManage) return <ReviewActivity />;
  return (
    <VStack gap={4}>
      <TabList value={tab} onChange={setTab} hasDivider>
        <Tab value="reviews" label="Reviews" />
        <Tab value="audit" label="Admin audit" />
        <Tab value="invite" label="Invite teammate" />
      </TabList>
      {tab === "reviews" ? <ReviewActivity /> : tab === "audit" ? <AuditLog /> : <InviteForm />}
    </VStack>
  );
}
function ReviewActivity() {
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [maxRows, setMaxRows] = useState(50);
  const initialParams = new URLSearchParams(window.location.search);
  const [query, setQuery] = useState(initialParams.get("logs-q") || "");
  const [repository, setRepository] = useState(initialParams.get("logs-repo") || "");
  const [eventType, setEventType] = useState(initialParams.get("logs-event") || "");
  const [selected, setSelected] = useState<ActivityEvent | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const isNarrow = useIsNarrowViewport();

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch<{ activity: ActivityEvent[] }>("/api/activity");
      if (signal?.aborted) return;
      setActivity(Array.isArray(response.activity) ? response.activity : []);
      setLoaded(true);
      setUpdatedAt(new Date().toISOString());
    } catch (err) {
      if (!signal?.aborted)
        setError(err instanceof Error ? err.message : "Could not load activity.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of [
      ["logs-q", query],
      ["logs-repo", repository],
      ["logs-event", eventType],
    ]) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`,
    );
  }, [query, repository, eventType]);

  const filtered = filterActivity(activity, query, repository, eventType);
  const visible = filtered.slice(0, maxRows);
  const repositories = [
    ...new Set(activity.map((event) => `${event.owner}/${event.repository}`)),
  ].sort();
  const eventTypes = [...new Set(activity.map((event) => event.event))].sort();
  const hasFilters = Boolean(query || repository || eventType);
  const resetFilters = () => {
    setQuery("");
    setRepository("");
    setEventType("");
    setMaxRows(50);
  };
  const inspect = (event: ActivityEvent) => {
    setSelected(event);
    setCopyState("idle");
  };
  const related = selected
    ? filterActivity(activity, "", "", "")
        .filter((event) => event.runId === selected.runId)
        .toReversed()
    : [];
  const rows: ActivityRow[] = visible.map((event) => ({ id: event.id, event }));
  const columns: TableColumn<ActivityRow>[] = [
    {
      key: "event",
      header: "Event",
      width: proportional(2),
      renderCell: ({ event }) => (
        <HStack gap={2} vAlign="center">
          <StatusDot
            variant={eventPresentation(event.event).tone}
            label={eventPresentation(event.event).tone}
          />
          <Link color="primary" weight="medium" isStandalone onClick={() => inspect(event)}>
            {eventPresentation(event.event).label}
          </Link>
        </HStack>
      ),
    },
    {
      key: "target",
      header: "Repository / PR",
      width: proportional(1.8),
      renderCell: ({ event }) => (
        <VStack gap={1}>
          <Text size="sm" weight="medium" className="strivon-wrap-anywhere">
            {event.owner}/{event.repository}
          </Text>
          <Text size="sm" color="secondary">
            Pull request #{event.prNumber}
          </Text>
        </VStack>
      ),
    },
    {
      key: "run",
      header: "Run ID",
      width: proportional(1),
      renderCell: ({ event }) => (
        <Link
          type="code"
          size="sm"
          color="secondary"
          onClick={() => {
            setQuery(event.runId);
            setMaxRows(50);
          }}
          tooltip="Show events for this run"
        >
          {event.runId.slice(0, 8)}
        </Link>
      ),
    },
    {
      key: "time",
      header: "Time",
      width: proportional(1.3),
      renderCell: ({ event }) => (
        <Text size="sm" color="secondary" hasTabularNumbers>
          {fmtDateTime(event.occurredAt)}
        </Text>
      ),
    },
  ];

  return (
    <VStack gap={5}>
      <PageHeader
        title="Activity logs"
        description="Trace every review, from the queue to GitHub."
        actions={
          <Button
            id="refresh-activity"
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} aria-hidden="true" />}
            label="Refresh logs"
            isLoading={loading}
            onClick={() => void load()}
          />
        }
      />
      {!loaded ? (
        <AsyncPageState
          loading={loading}
          error={error}
          errorTitle="Couldn’t load activity"
          loadingLabel="Loading activity logs…"
          onRetry={() => void load()}
        />
      ) : (
        <>
          {error ? (
            <Banner status="error" title="Couldn’t refresh logs" description={error} />
          ) : null}
          <Grid
            columns={{ minWidth: 180, max: 3, repeat: "fit" }}
            gap={3}
            className="strivon-filter-bar"
          >
            <TextInput
              id="activity-query"
              type="search"
              label="Search logs"
              value={query}
              onChange={(value) => {
                setQuery(value);
                setMaxRows(50);
              }}
              placeholder="Repository, PR, event or run ID"
              size="sm"
            />
            <SelectorField
              id="activity-repository"
              label="Repository"
              value={repository}
              onChange={(value) => {
                setRepository(value);
                setMaxRows(50);
              }}
              hasClear
              hasSearch={repositories.length > 5}
              placeholder="All repositories"
              size="sm"
              options={repositories.map((repo) => ({ value: repo, label: repo }))}
            />
            <SelectorField
              id="activity-event"
              label="Event"
              value={eventType}
              onChange={(value) => {
                setEventType(value);
                setMaxRows(50);
              }}
              hasClear
              placeholder="All events"
              size="sm"
              options={eventTypes.map((event) => ({
                value: event,
                label: eventPresentation(event).label,
              }))}
            />
          </Grid>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <HStack gap={3} vAlign="center" wrap="wrap">
              <Text size="sm" color="secondary" role="status" hasTabularNumbers>
                {visible.length} of {filtered.length} {hasFilters ? "matching " : ""}events
              </Text>
              {hasFilters ? (
                <Button
                  label="Clear filters"
                  variant="ghost"
                  size="sm"
                  icon={<X size={14} aria-hidden="true" />}
                  onClick={resetFilters}
                />
              ) : null}
            </HStack>
            <Text size="sm" color="secondary">
              Newest first · Updated{" "}
              {updatedAt
                ? new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                : "—"}
            </Text>
          </HStack>
          <VStack className="strivon-data-section" gap={0}>
            {rows.length ? (
              isNarrow ? (
                <VStack gap={0} className="strivon-row-list">
                  {visible.map((event) => (
                    <VStack key={event.id} gap={2} paddingBlock={4}>
                      <HStack gap={2} vAlign="center">
                        <StatusDot
                          variant={eventPresentation(event.event).tone}
                          label={eventPresentation(event.event).tone}
                        />
                        <Link color="primary" weight="medium" onClick={() => inspect(event)}>
                          {eventPresentation(event.event).label}
                        </Link>
                      </HStack>
                      <Text size="sm" className="strivon-wrap-anywhere">
                        {event.owner}/{event.repository} #{event.prNumber}
                      </Text>
                      <Text size="sm" color="secondary">
                        {fmtDateTime(event.occurredAt)} · {event.runId.slice(0, 8)}
                      </Text>
                    </VStack>
                  ))}
                </VStack>
              ) : (
                <ResponsiveTable label="Pipeline activity events">
                  <Table
                    data={rows}
                    columns={columns}
                    idKey="id"
                    aria-label="Pipeline activity events"
                    density="compact"
                    hasHover
                  />
                </ResponsiveTable>
              )
            ) : (
              <EmptyState
                title={
                  hasFilters ? "No events match these filters" : "Your review history starts here"
                }
                description={
                  hasFilters
                    ? "Try a different keyword, repository, or event type."
                    : "Open a pull request in an enabled repository. Its queue, processing, and publication events will appear here."
                }
                actions={
                  hasFilters ? (
                    <Button
                      label="Clear filters"
                      variant="secondary"
                      size="sm"
                      onClick={resetFilters}
                    />
                  ) : undefined
                }
              />
            )}
            {visible.length < filtered.length ? (
              <HStack hAlign="center" paddingBlock={4}>
                <Button
                  label={`Show ${Math.min(50, filtered.length - visible.length)} more events`}
                  variant="secondary"
                  size="sm"
                  icon={<ArrowDown size={14} aria-hidden="true" />}
                  onClick={() => setMaxRows((value) => value + 50)}
                />
              </HStack>
            ) : null}
          </VStack>
        </>
      )}
      <Drawer
        isOpen={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        label="Activity event details"
        side="end"
        width="min(36rem, 100vw)"
        padding={5}
      >
        {selected ? (
          <VStack gap={5}>
            <HStack hAlign="between" vAlign="start" gap={3}>
              <VStack gap={2}>
                <Heading level={2}>{eventPresentation(selected.event).label}</Heading>
                <Text color="secondary">
                  {selected.owner}/{selected.repository} #{selected.prNumber}
                </Text>
              </VStack>
              <Button label="Close" variant="ghost" size="sm" onClick={() => setSelected(null)} />
            </HStack>
            <Text color="secondary">{eventPresentation(selected.event).description}</Text>
            <Divider />
            <VStack gap={3}>
              <KeyValueRow label="Occurred" value={fmtDateTime(selected.occurredAt)} />
              <KeyValueRow label="Event type" value={selected.event} isCode />
              <KeyValueRow label="Event ID" value={selected.id} isCode />
              <KeyValueRow label="Run ID" value={selected.runId} isCode />
            </VStack>
            <HStack gap={2} wrap="wrap">
              <Button
                label={copyState === "copied" ? "Run ID copied" : "Copy run ID"}
                icon={
                  copyState === "copied" ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )
                }
                variant="secondary"
                size="sm"
                onClick={() => {
                  void copyToClipboard(selected.runId)
                    .then(() => setCopyState("copied"))
                    .catch(() => setCopyState("error"));
                }}
              />
              <Button
                label="Filter to this run"
                variant="ghost"
                size="sm"
                icon={<Search size={14} aria-hidden="true" />}
                onClick={() => {
                  resetFilters();
                  setQuery(selected.runId);
                  setSelected(null);
                }}
              />
            </HStack>
            {copyState === "error" ? (
              <Banner
                status="error"
                title="Couldn’t copy run ID"
                description="Select and copy the run ID above."
              />
            ) : null}
            <Divider />
            <VStack gap={3}>
              <Heading level={3}>Run history</Heading>
              <Text size="sm" color="secondary">
                Oldest first · Events available in this log window
              </Text>
              <VStack gap={0} className="strivon-row-list">
                {related.map((event) => (
                  <HStack key={event.id} gap={3} paddingBlock={3} vAlign="start">
                    <StatusDot
                      variant={eventPresentation(event.event).tone}
                      label={eventPresentation(event.event).tone}
                    />
                    <VStack gap={1}>
                      <Text size="sm" weight="medium">
                        {eventPresentation(event.event).label}
                      </Text>
                      <Text size="sm" color="secondary">
                        {fmtDateTime(event.occurredAt)}
                      </Text>
                    </VStack>
                  </HStack>
                ))}
              </VStack>
            </VStack>
          </VStack>
        ) : null}
      </Drawer>
    </VStack>
  );
}
