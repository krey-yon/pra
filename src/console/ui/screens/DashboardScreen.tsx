import { useCallback, useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Heading, Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import {
  apiFetch,
  fmtCompactTokens,
  fmtDurationSeconds,
  fmtNumber,
  fmtPercent,
} from "../api.ts";
import { DailyVolumeCard, SeverityAndQueueStack } from "../components/Charts.tsx";
import { AsyncPageState, PageHeader } from "../components/ConsoleLayout.tsx";
import { ReviewRunDrawer, ReviewRunsTable } from "../components/ReviewRunWidgets.tsx";
import type { ConsoleRoute, DashboardData, ReviewRun } from "../types.ts";

export function DashboardScreen({
  onNavigate,
}: {
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [days, setDays] = useState<7 | 30>(7);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedRun, setSelectedRun] = useState<ReviewRun | null>(null);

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

  if ((loading && !data) || (error && !data)) {
    return (
      <AsyncPageState
        loading={loading && !data}
        error={error && !data ? error : ""}
        errorTitle="Couldn’t load dashboard"
        loadingLabel="Loading dashboard…"
        onRetry={() => void load(days)}
      />
    );
  }

  if (!data) return null;

  const k = data.kpis;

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
      note: `Total ${fmtCompactTokens(k.inputTokens + k.outputTokens)} tokens · Coverage ${fmtPercent(k.usageCoverage)}`,
    },
  ] as const;

  return (
    <VStack gap={5}>
      <PageHeader
        title="Dashboard"
        description="Live review throughput, completion rate, latency, and token usage across repositories."
        actions={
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
            <DropdownMenu
              button={{ label: "Jump to", variant: "ghost", size: "sm" }}
              items={[
                { label: "Repositories", onClick: () => onNavigate("repositories") },
              { label: "All reviews", onClick: () => onNavigate("reviews") },
              { label: "Published findings", onClick: () => onNavigate("findings") },
              { type: "divider" },
              { label: "Models & settings", onClick: () => onNavigate("settings") },
            ]}
          />
        </HStack>
        }
      />

      <Grid columns={{ minWidth: 210, max: 3, repeat: "fit" }} gap={3} aria-label="Review KPIs">
        {kpiCards.map((tile) => (
          <Card key={tile.label} padding={4}>
            <VStack gap={1}>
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
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <HStack gap={2} vAlign="center">
              <Heading level={2}>Recent reviews</Heading>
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

          {data.recentRuns.length ? (
            <ReviewRunsTable
              runs={data.recentRuns}
              label="Recent pull request reviews"
              onSelectRun={setSelectedRun}
            />
          ) : (
            <EmptyState
              title="No pull request activity yet"
              description="Enable a repository, open a pull request, or comment /review to queue your first run."
              actions={
                <Button
                  variant="secondary"
                  size="sm"
                  label="Browse repositories"
                  onClick={() => onNavigate("repositories")}
                />
              }
              isCompact
            />
          )}
        </VStack>
      </Card>

      <ReviewRunDrawer
        run={selectedRun}
        onClose={() => setSelectedRun(null)}
        onViewFindings={() => onNavigate("findings")}
      />
    </VStack>
  );
}
