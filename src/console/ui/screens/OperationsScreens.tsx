import { useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Drawer } from "@astryxdesign/core/Drawer";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Popover } from "@astryxdesign/core/Popover";
import { Slider } from "@astryxdesign/core/Slider";
import { Table, pixel, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import {
  apiFetch,
  badgeVariantForStatus,
  copyToClipboard,
  fmtDateTime,
  fmtNumber,
  safeGithubUrl,
} from "../api.ts";
import { SelectorField } from "../components/FormPrimitives.tsx";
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
      width: proportional(2.2),
      renderCell: ({ repo }) => (
        <VStack gap={0.5} hAlign="start">
          <Button
            variant="ghost"
            size="sm"
            label={`${repo.owner}/${repo.name}`}
            onClick={() => void openTree(repo, "")}
          />
          <Text size="sm" color="secondary" maxLines={1}>
            {repo.description || "No description"}
          </Text>
        </VStack>
      ),
    },
    {
      key: "visibility",
      header: "Visibility",
      width: pixel(110),
      renderCell: ({ repo }) => (
        <Badge variant="neutral" label={repo.private ? "Private" : "Public"} />
      ),
    },
    {
      key: "branch",
      header: "Branch",
      width: pixel(120),
      renderCell: ({ repo }) => (
        <Text type="code" size="sm">
          {repo.defaultBranch}
        </Text>
      ),
    },
    {
      key: "status",
      header: "Reviews",
      width: pixel(110),
      renderCell: ({ repo }) => (
        <Badge
          variant={repo.enabled ? "success" : "neutral"}
          label={repo.enabled ? "enabled" : "disabled"}
        />
      ),
    },
    {
      key: "link",
      header: "GitHub",
      width: pixel(96),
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

  if (loading) {
    return (
      <Text color="secondary" role="status">
        Loading repositories…
      </Text>
    );
  }
  if (error) return <Banner status="error" title={error} />;

  return (
    <VStack gap={5}>
      <HStack hAlign="between" vAlign="end" wrap="wrap" gap={4}>
        <VStack gap={0.5}>
          <Heading level={1} type="display-3">
            Repositories
          </Heading>
          <Text color="secondary">
            Click any repository to inspect its source tree in the side drawer.
          </Text>
        </VStack>
        <Button
          id="manage-repositories"
          variant="secondary"
          size="sm"
          label="Manage selection"
          onClick={() => onNavigate("settings")}
        />
      </HStack>

      <Card padding={4}>
        {rows.length ? (
          <Table
            data={rows}
            columns={columns}
            idKey="id"
            aria-label="Installed repositories"
            density="compact"
            hasHover
          />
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
        width={580}
        padding={5}
      >
        {browsingRepo ? (
          <VStack gap={4} id="code-browser">
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Heading level={2}>
                  {browsingRepo.owner}/{browsingRepo.name}
                </Heading>
                <Badge variant="neutral" label={browsingRepo.defaultBranch} />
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

            <Text type="code" size="sm" color="secondary">
              /{treeData?.path || ""}
            </Text>

            <Divider />

            {treeLoading ? (
              <Text color="secondary" role="status">
                Loading repository code…
              </Text>
            ) : treeError ? (
              <Banner status="error" title={treeError} />
            ) : treeData?.kind === "file" ? (
              <pre className="strivon-code-viewer">
                <code>{treeData.content || ""}</code>
              </pre>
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

interface ReviewRow extends Record<string, unknown> {
  id: string;
  run: ReviewRun;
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

  const rows: ReviewRow[] = visible.map((run) => ({ id: run.id, run }));
  const columns: TableColumn<ReviewRow>[] = [
    {
      key: "pr",
      header: "Pull request",
      width: proportional(2.2),
      renderCell: ({ run }) => (
        <VStack gap={0.5} hAlign="start">
          <Button
            variant="ghost"
            size="sm"
            label={`${run.owner}/${run.repository} #${run.prNumber}`}
            onClick={() => setInspectRun(run)}
          />
          <Text type="code" size="sm" color="secondary" hasTabularNumbers>
            {run.headSha ? run.headSha.slice(0, 10) : "Head pending"}
          </Text>
        </VStack>
      ),
    },
    {
      key: "command",
      header: "Command",
      width: pixel(110),
      renderCell: ({ run }) => <Badge variant="neutral" label={`/${run.command}`} />,
    },
    {
      key: "status",
      header: "Status",
      width: pixel(130),
      renderCell: ({ run }) => (
        <Badge
          variant={badgeVariantForStatus(run.status)}
          label={run.status.replaceAll("_", " ")}
        />
      ),
    },
    {
      key: "findings",
      header: "Findings",
      width: pixel(96),
      renderCell: ({ run }) => (
        <Text type="code" hasTabularNumbers>
          {fmtNumber(run.findings)}
        </Text>
      ),
    },
    {
      key: "queued",
      header: "Received",
      width: pixel(165),
      renderCell: ({ run }) => (
        <Text size="sm" color="secondary" hasTabularNumbers>
          {fmtDateTime(run.queuedAt)}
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

  if (loading) {
    return (
      <Text color="secondary" role="status">
        Loading reviews…
      </Text>
    );
  }
  if (error) return <Banner status="error" title={error} />;

  return (
    <VStack gap={4}>
      <HStack hAlign="between" vAlign="end" wrap="wrap" gap={3}>
        <VStack gap={0.5}>
          <Heading level={1} type="display-3">
            Reviews
          </Heading>
          <Text color="secondary">
            Review, describe, and ask runs from the last 30 days. Click any row to inspect details.
          </Text>
        </VStack>
        <Popover
          label="Display options"
          width={280}
          padding={4}
          content={
            <VStack gap={3}>
              <Slider
                label="Visible rows"
                min={10}
                max={100}
                step={10}
                value={maxRows}
                onChange={(v: number) => setMaxRows(v)}
              />
              <Button
                id="clear-filters"
                variant="ghost"
                size="sm"
                label="Reset all filters"
                onClick={() => {
                  setQuery("");
                  setRepoFilter("");
                  setStatusFilter("");
                  setMaxRows(50);
                }}
              />
            </VStack>
          }
        >
          <Button variant="secondary" size="sm" label={`Showing ${visible.length} rows`} />
        </Popover>
      </HStack>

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

      <Card padding={4} id="filtered-results">
        {rows.length ? (
          <Table
            data={rows}
            columns={columns}
            idKey="id"
            aria-label="Pull request review runs"
            density="compact"
            hasHover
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

      <Drawer
        isOpen={inspectRun !== null}
        onOpenChange={(open) => {
          if (!open) setInspectRun(null);
        }}
        label="Review run inspector"
        side="end"
        width={460}
        padding={5}
      >
        {inspectRun ? (
          <VStack gap={4}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <Heading level={2}>
                {inspectRun.owner}/{inspectRun.repository} #{inspectRun.prNumber}
              </Heading>
              <Badge
                variant={badgeVariantForStatus(inspectRun.status)}
                label={inspectRun.status.replaceAll("_", " ")}
              />
            </HStack>
            <Divider />
            <VStack gap={2}>
              <HStack hAlign="between">
                <Text size="sm" color="secondary">
                  Command
                </Text>
                <Badge variant="neutral" label={`/${inspectRun.command}`} />
              </HStack>
              <HStack hAlign="between">
                <Text size="sm" color="secondary">
                  Findings emitted
                </Text>
                <Text type="code" size="sm" weight="semibold">
                  {fmtNumber(inspectRun.findings)}
                </Text>
              </HStack>
              <HStack hAlign="between">
                <Text size="sm" color="secondary">
                  Commit SHA
                </Text>
                <Text type="code" size="sm">
                  {inspectRun.headSha || "Pending"}
                </Text>
              </HStack>
              <HStack hAlign="between">
                <Text size="sm" color="secondary">
                  Received
                </Text>
                <Text size="sm" hasTabularNumbers>
                  {fmtDateTime(inspectRun.queuedAt)}
                </Text>
              </HStack>
              {inspectRun.publishedAt ? (
                <HStack hAlign="between">
                  <Text size="sm" color="secondary">
                    Published
                  </Text>
                  <Text size="sm" hasTabularNumbers>
                    {fmtDateTime(inspectRun.publishedAt)}
                  </Text>
                </HStack>
              ) : null}
            </VStack>
            {safeGithubUrl(inspectRun.githubUrl) ? (
              <Link
                href={safeGithubUrl(inspectRun.githubUrl)!}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open pull request on GitHub ↗
              </Link>
            ) : null}
          </VStack>
        ) : null}
      </Drawer>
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
      width: pixel(105),
      renderCell: ({ finding }) => (
        <Badge variant={badgeVariantForStatus(finding.severity)} label={finding.severity} />
      ),
    },
    {
      key: "finding",
      header: "Finding",
      width: proportional(3),
      renderCell: ({ finding }) => (
        <VStack gap={0.5} hAlign="start">
          <Button
            variant="ghost"
            size="sm"
            label={`${finding.path}:${finding.line}`}
            onClick={() => {
              setCopiedLoc(false);
              setInspectFinding(finding);
            }}
          />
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
      width: pixel(160),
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

  if (loading) {
    return (
      <Text color="secondary" role="status">
        Loading findings…
      </Text>
    );
  }
  if (error) return <Banner status="error" title={error} />;

  return (
    <VStack gap={4}>
      <HStack hAlign="between" vAlign="end" wrap="wrap" gap={3}>
        <VStack gap={0.5}>
          <Heading level={1} type="display-3">
            Findings
          </Heading>
          <Text color="secondary">
            Published inline findings anchored to reviewed hunks. Click a file path to inspect.
          </Text>
        </VStack>
        <Popover
          label="Display options"
          width={280}
          padding={4}
          content={
            <VStack gap={3}>
              <Slider
                label="Visible rows"
                min={10}
                max={250}
                step={10}
                value={maxRows}
                onChange={(v: number) => setMaxRows(v)}
              />
              <Button
                id="clear-filters"
                variant="ghost"
                size="sm"
                label="Reset all filters"
                onClick={() => {
                  setQuery("");
                  setRepoFilter("");
                  setStatusFilter("");
                  setMaxRows(50);
                }}
              />
            </VStack>
          }
        >
          <Button variant="secondary" size="sm" label={`Showing ${visible.length} rows`} />
        </Popover>
      </HStack>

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

      <Card padding={4} id="filtered-results">
        {rows.length ? (
          <Table
            data={rows}
            columns={columns}
            idKey="id"
            aria-label="Published review findings"
            density="compact"
            hasHover
          />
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
        width={500}
        padding={5}
      >
        {inspectFinding ? (
          <VStack gap={4}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <Badge
                variant={badgeVariantForStatus(inspectFinding.severity)}
                label={`${inspectFinding.severity} severity`}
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

  if (loading) {
    return (
      <Text color="secondary" role="status">
        Loading activity…
      </Text>
    );
  }
  if (error) return <Banner status="error" title={error} />;

  const visible = activity.slice(0, maxRows);
  const rows: ActivityRow[] = visible.map((event) => ({ id: event.id, event }));
  const columns: TableColumn<ActivityRow>[] = [
    {
      key: "event",
      header: "Pipeline event",
      width: proportional(1.6),
      renderCell: ({ event }) => (
        <Badge variant="neutral" label={String(event.event).replaceAll("_", " ")} />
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
      width: pixel(110),
      renderCell: ({ event }) => (
        <Text type="code" size="sm" color="secondary" hasTabularNumbers>
          {event.runId.slice(0, 8)}
        </Text>
      ),
    },
    {
      key: "time",
      header: "Occurred",
      width: pixel(165),
      renderCell: ({ event }) => (
        <Text size="sm" color="secondary" hasTabularNumbers>
          {fmtDateTime(event.occurredAt)}
        </Text>
      ),
    },
  ];

  return (
    <VStack gap={4}>
      <HStack hAlign="between" vAlign="end" wrap="wrap" gap={3}>
        <VStack gap={0.5}>
          <Heading level={1} type="display-3">
            Activity
          </Heading>
          <Text color="secondary">Durable lifecycle events from your review worker pipeline.</Text>
        </VStack>
        <Popover
          label="Display options"
          width={260}
          padding={4}
          content={
            <Slider
              label="Visible events"
              min={10}
              max={200}
              step={10}
              value={maxRows}
              onChange={(v: number) => setMaxRows(v)}
            />
          }
        >
          <Button variant="secondary" size="sm" label={`Showing ${visible.length} events`} />
        </Popover>
      </HStack>

      <Card padding={4}>
        {rows.length ? (
          <Table
            data={rows}
            columns={columns}
            idKey="id"
            aria-label="Pipeline activity events"
            density="compact"
            hasHover
          />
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
