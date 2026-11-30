import { useCallback, useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Table, pixel, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import {
  apiFetch,
  badgeVariantForStatus,
  fmtCompactTokens,
  fmtDateTime,
  fmtDurationSeconds,
  fmtNumber,
  fmtPercent,
  safeGithubUrl,
} from "../api.ts";
import { DailyVolumeCard, SeverityAndQueueStack } from "../components/Charts.tsx";
import type { ConsoleRoute, DashboardData, ReviewRun } from "../types.ts";

interface RecentRunRow extends Record<string, unknown> {
  id: string;
  run: ReviewRun;
}

export function DashboardScreen({
  onNavigate,
}: {
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [days, setDays] = useState<7 | 30>(7);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (windowDays: 7 | 30) => {
    setLoading(true);
    setError("");
    try {
      const next = await apiFetch<DashboardData>(`/api/dashboard?days=${windowDays}`);
      setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load dashboard telemetry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
  }, [days, load]);

  if (loading && !data) {
    return (
      <VStack gap={4}>
        <Text color="secondary" role="status">
          Loading dashboard…
        </Text>
      </VStack>
    );
  }

  if (error && !data) {
    return (
      <Banner
        status="error"
        title="Couldn’t load dashboard"
        description={error}
        endContent={
          <Button variant="secondary" size="sm" label="Try again" onClick={() => void load(days)} />
        }
      />
    );
  }

  if (!data) return null;

  const k = data.kpis;
  const recentRows: RecentRunRow[] = data.recentRuns.map((run) => ({ id: run.id, run }));

  const columns: TableColumn<RecentRunRow>[] = [
    {
      key: "pr",
      header: "Pull request",
      width: proportional(2.2),
      renderCell: ({ run }) => {
        const href = safeGithubUrl(run.githubUrl);
        const label = `${run.owner}/${run.repository} #${run.prNumber}`;
        return (
          <VStack gap={0.5}>
            {href ? (
              <Link href={href} target="_blank" rel="noopener noreferrer">
                {label}
              </Link>
            ) : (
              <Text weight="medium">{label}</Text>
            )}
            <Text type="code" size="sm" color="secondary" hasTabularNumbers>
              {run.headSha ? run.headSha.slice(0, 10) : "Head pending"}
            </Text>
          </VStack>
        );
      },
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

  const kpiCards = [
    {
      label: "Published reviews",
      value: fmtNumber(k.publishedReviews),
      note: "Completed review runs",
    },
    {
      label: "Completion rate",
      value: fmtPercent(k.completionRate),
      note: k.completionRate !== null ? "Published vs terminal runs" : "No terminal runs yet",
    },
    {
      label: "P95 latency",
      value: fmtDurationSeconds(k.p95LatencySeconds),
      note: k.p95LatencySeconds !== null ? "Queued to published" : "No completed samples",
    },
    {
      label: "Published findings",
      value: fmtNumber(k.publishedFindings),
      note: "Inline PR comments",
    },
    {
      label: "Active repositories",
      value: `${fmtNumber(k.activeRepositories)} / ${fmtNumber(k.enabledRepositories)}`,
      note: "Active vs enabled",
    },
    {
      label: "Token usage",
      value: `${fmtCompactTokens(k.inputTokens)} in / ${fmtCompactTokens(k.outputTokens)} out`,
      note:
        typeof k.estimatedCostUsd === "number"
          ? `Est. $${k.estimatedCostUsd.toFixed(2)} · Coverage ${fmtPercent(k.usageCoverage)}`
          : `Coverage ${fmtPercent(k.usageCoverage)} · Pricing unavailable`,
    },
  ] as const;

  return (
    <VStack gap={6}>
      <HStack hAlign="between" vAlign="end" wrap="wrap" gap={4}>
        <VStack gap={1}>
          <Heading level={1} type="display-3">
            Dashboard
          </Heading>
          <Text color="secondary">
            Live review throughput, completion rate, latency, and token usage across enabled
            repositories.
          </Text>
        </VStack>

        <HStack gap={2} vAlign="center" wrap="wrap">
          <SegmentedControl
            label="Dashboard time window"
            size="sm"
            value={String(days)}
            onChange={(val) => setDays(val === "30" ? 30 : 7)}
          >
            <SegmentedControlItem value="7" label="7 days" />
            <SegmentedControlItem value="30" label="30 days" />
          </SegmentedControl>
          <Button
            id="refresh-dashboard"
            variant="secondary"
            size="sm"
            isLoading={loading}
            label="Refresh"
            onClick={() => void load(days)}
          />
        </HStack>
      </HStack>

      <Grid columns={{ minWidth: 210, max: 3, repeat: "fit" }} gap={3} aria-label="Review KPIs">
        {kpiCards.map((tile) => (
          <Card key={tile.label} padding={4}>
            <VStack gap={1.5}>
              <Text size="sm" color="secondary" weight="medium">
                {tile.label}
              </Text>
              <Text type="code" size="xl" weight="semibold" hasTabularNumbers>
                {tile.value}
              </Text>
              <Text size="sm" color="secondary">
                {tile.note}
              </Text>
            </VStack>
          </Card>
        ))}
      </Grid>

      <Grid columns={{ minWidth: 320, max: 2, repeat: "fit" }} gap={4}>
        <DailyVolumeCard dailyReviews={data.dailyReviews} daysCount={days} asOf={data.asOf} />
        <SeverityAndQueueStack
          severityDistribution={data.severityDistribution}
          queue={data.queue}
        />
      </Grid>

      <Card padding={5}>
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <HStack gap={2} vAlign="center">
              <Heading level={2}>
                Recent reviews
              </Heading>
              <Badge variant="neutral" label={`${data.recentRuns.length}`} />
            </HStack>
            <Button
              id="all-reviews"
              variant="ghost"
              size="sm"
              label="View all →"
              onClick={() => onNavigate("reviews")}
            />
          </HStack>

          {recentRows.length ? (
            <Table
              data={recentRows}
              columns={columns}
              idKey="id"
              aria-label="Recent pull request reviews"
              density="compact"
              hasHover
            />
          ) : (
            <EmptyState
              title="Your first review starts with a pull request"
              description="Open a pull request on an enabled repository or comment /review on an open PR."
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
      </Card>

      <Text size="sm" color="secondary">
        {data.usageNote}
      </Text>
    </VStack>
  );
}
