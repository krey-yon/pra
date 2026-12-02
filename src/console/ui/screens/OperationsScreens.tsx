import { useEffect, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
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
import {
  apiFetch,
  copyToClipboard,
  fmtDateTime,
  safeGithubUrl,
} from "../api.ts";
import {
  AsyncPageState,
  PageHeader,
  ResponsiveTable,
  StatusToken,
} from "../components/ConsoleLayout.tsx";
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
  const [browsingRepo, setBrowsingRepo] = useState<RepositoryItem | null>(null);
  const [treeData, setTreeData] = useState<RepoTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void apiFetch<{ repositories: RepositoryItem[] }>("/api/repositories")
      .then((res) => {
        if (!cancelled) setRepositories(Array.isArray(res.repositories) ? res.repositories : []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load repositories.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const rows: RepoRow[] = repositories.map((repo) => ({ id: repo.githubId, repo }));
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
      renderCell: ({ repo }) => (
        <Token label={repo.private ? "Private" : "Public"} size="sm" />
      ),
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
        errorTitle="Couldn’t load repositories"
        loadingLabel="Loading repositories…"
      />
    );
  }

  return (
    <VStack gap={5}>
      <PageHeader
        title="Repositories"
        description="Click any repository to inspect its source tree in the side drawer."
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

      <Card padding={5}>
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
            title="No repositories connected"
            description="Verify your GitHub App connection in Settings to discover installed repositories."
            isCompact
          />
        )}
      </Card>

      <Drawer
        isOpen={browsingRepo !== null}
        onOpenChange={(open) => {
          if (!open) setBrowsingRepo(null);
        }}
        label={browsingRepo ? `${browsingRepo.owner}/${browsingRepo.name}` : "Repository browser"}
        side="end"
        width="min(580px, 100vw)"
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
                  label="↑ Up"
                  onClick={() =>
                    void openTree(
                      browsingRepo,
                      treeData.path.split("/").slice(0, -1).join("/"),
                    )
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
                    label={`${entry.kind === "directory" ? "[DIR] " : "[FILE] "}${entry.name}`}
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
  const initialParams = new URLSearchParams(window.location.search);
  const [query, setQuery] = useState(initialParams.get("reviews-q") || "");
  const [repoFilter, setRepoFilter] = useState(initialParams.get("reviews-repo") || "");
  const [statusFilter, setStatusFilter] = useState(initialParams.get("reviews-status") || "");
  const [maxRows, setMaxRows] = useState(50);
  const [inspectRun, setInspectRun] = useState<ReviewRun | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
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
  }, []);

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
        errorTitle="Couldn’t load reviews"
        loadingLabel="Loading reviews…"
      />
    );
  }

  return (
    <VStack gap={5}>
      <PageHeader
        title="Reviews"
        description="Review, describe, and ask runs from the last 30 days. Click any row to inspect details."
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

      <Grid columns={{ minWidth: 180, max: 3, repeat: "fit" }} gap={3}>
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

      <Text id="result-count" size="sm" color="secondary" role="status" hasTabularNumbers>
        {visible.length} of {filtered.length} matching reviews ({reviews.length} loaded)
      </Text>

      <Card padding={5} id="filtered-results">
        {visible.length ? (
          <ReviewRunsTable
            runs={visible}
            label="Pull request review runs"
            onSelectRun={setInspectRun}
          />
        ) : reviews.length ? (
          <EmptyState title="No matches" description="Try another keyword or clear filters." isCompact />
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
      </Card>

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
  const initialParams = new URLSearchParams(window.location.search);
  const [query, setQuery] = useState(initialParams.get("findings-q") || "");
  const [repoFilter, setRepoFilter] = useState(initialParams.get("findings-repo") || "");
  const [statusFilter, setStatusFilter] = useState(initialParams.get("findings-status") || "");
  const [maxRows, setMaxRows] = useState(50);
  const [inspectFinding, setInspectFinding] = useState<FindingItem | null>(null);
  const [copiedLoc, setCopiedLoc] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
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
  }, []);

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

      <Grid columns={{ minWidth: 180, max: 3, repeat: "fit" }} gap={3}>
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

      <Text id="result-count" size="sm" color="secondary" role="status" hasTabularNumbers>
        {visible.length} of {filtered.length} matching findings ({findings.length} loaded)
      </Text>

      <Card padding={5} id="filtered-results">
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
          <EmptyState title="No matches" description="Try another keyword or clear filters." isCompact />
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
      </Card>

      <Drawer
        isOpen={inspectFinding !== null}
        onOpenChange={(open) => {
          if (!open) setInspectFinding(null);
        }}
        label="Finding inspector"
        side="end"
        width="min(500px, 100vw)"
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

            <HStack gap={2} wrap="wrap">
              <Button
                variant="secondary"
                size="sm"
                label={copiedLoc ? "Copied path:line" : "Copy location"}
                onClick={() => {
                  void copyToClipboard(`${inspectFinding.path}:${inspectFinding.line}`)
                    .then(() => setCopiedLoc(true))
                    .catch(() => {});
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

export function ActivityScreen() {
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [maxRows, setMaxRows] = useState(50);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void apiFetch<{ activity: ActivityEvent[] }>("/api/activity")
      .then((res) => {
        if (!cancelled) setActivity(Array.isArray(res.activity) ? res.activity : []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load activity.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading || error) {
    return (
      <AsyncPageState
        loading={loading}
        error={error}
        errorTitle="Couldn’t load activity"
        loadingLabel="Loading activity…"
      />
    );
  }

  const visible = activity.slice(0, maxRows);
  const rows: ActivityRow[] = visible.map((event) => ({ id: event.id, event }));
  const columns: TableColumn<ActivityRow>[] = [
    {
      key: "event",
      header: "Pipeline event",
      width: proportional(1.6),
      renderCell: ({ event }) => (
        <Token label={String(event.event).replaceAll("_", " ")} size="sm" />
      ),
    },
    {
      key: "target",
      header: "Repository / PR",
      width: proportional(2),
      renderCell: ({ event }) => (
        <Text weight="medium">
          {event.owner}/{event.repository} #{event.prNumber}
        </Text>
      ),
    },
    {
      key: "run",
      header: "Run ID",
      width: proportional(0.9),
      renderCell: ({ event }) => (
        <Text type="code" size="sm" color="secondary" hasTabularNumbers>
          {event.runId.slice(0, 8)}
        </Text>
      ),
    },
    {
      key: "time",
      header: "Occurred",
      width: proportional(1.2),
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
        title="Activity"
        description="Durable lifecycle events from your review worker pipeline."
        actions={
          <DisplayLimitPopover
            visibleCount={visible.length}
            maxRows={maxRows}
            max={200}
            itemLabel="events"
            sliderLabel="Visible events"
            onChangeMaxRows={setMaxRows}
          />
        }
      />

      <Card padding={5}>
        {rows.length ? (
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
        ) : (
          <EmptyState
            title="No review activity yet"
            description="Queue, generation, and publication events appear after the first pull request arrives."
            isCompact
          />
        )}
      </Card>
    </VStack>
  );
}
