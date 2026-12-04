import { useCallback, useEffect, useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { ArrowRight, CalendarDays, GitPullRequest, RefreshCw } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch } from "../api.ts";
import { DailyVolumeCard, SeverityAndQueueStack } from "../components/Charts.tsx";
import { ActivityFeed, PanelTitle, ReviewSummary } from "../components/DashboardPanels.tsx";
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
  const requestId = useRef(0);
  const [selectedRun, setSelectedRun] = useState<ReviewRun | null>(null);

  const load = useCallback(async (windowDays: 7 | 30) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const next = await apiFetch<DashboardData>(`/api/dashboard?days=${windowDays}`);
      if (currentRequest === requestId.current) setData(next);
    } catch (err) {
      if (currentRequest === requestId.current)
        setError(err instanceof Error ? err.message : "Could not load dashboard telemetry.");
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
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

  const rangeEnd = new Date(data.asOf);
  const rangeStart = new Date(rangeEnd);
  rangeStart.setUTCDate(rangeStart.getUTCDate() - data.days + 1);
  const dateFormat = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  });
  const dateLabel = `${dateFormat.format(rangeStart)} – ${dateFormat.format(rangeEnd)}`;

  return (
    <VStack gap={4} className="strivon-dashboard">
      <PageHeader
        title="Dashboard"
        description="A clear view of your reviews, findings, and what needs attention."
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
              icon={<RefreshCw size={14} aria-hidden="true" />}
              label="Refresh"
              onClick={() => void load(days)}
            />
            <HStack
              gap={2}
              vAlign="center"
              className="strivon-date-range"
              aria-label="Reporting period in UTC"
            >
              <Icon icon={CalendarDays} size="sm" />
              <Text size="sm" hasTabularNumbers>
                {dateLabel}
              </Text>
            </HStack>
          </HStack>
        }
      />

      {error ? (
        <Banner
          status="error"
          title="Refresh failed"
          description={error}
          endContent={
            <Button
              label="Try again"
              variant="secondary"
              size="sm"
              onClick={() => void load(days)}
            />
          }
        />
      ) : null}
      <ReviewSummary data={data} />

      <Grid
        columns={{ minWidth: 300, max: 2, repeat: "fit" }}
        gap={4}
        className="strivon-dashboard-charts"
      >
        <DailyVolumeCard dailyReviews={data.dailyReviews} daysCount={data.days} asOf={data.asOf} />
        <SeverityAndQueueStack
          severityDistribution={data.severityDistribution}
          queue={data.queue}
        />
      </Grid>

      <Grid columns={{ minWidth: 300, max: 2 }} gap={4} className="strivon-dashboard-bottom">
        <Card padding={5} className="strivon-recent-panel">
          <VStack gap={4}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <HStack gap={2} vAlign="center">
                <PanelTitle title="Recent reviews" icon={GitPullRequest} />
                <Badge variant="neutral" label={`${data.recentRuns.length}`} />
              </HStack>
              <Button
                id="all-reviews"
                variant="ghost"
                size="sm"
                label="All reviews"
                endContent={<Icon icon={ArrowRight} size="sm" />}
                onClick={() => onNavigate("reviews")}
              />
            </HStack>
            {data.recentRuns.length ? (
              <ReviewRunsTable
                runs={data.recentRuns.slice(0, 3)}
                label="Recent pull request reviews"
                onSelectRun={setSelectedRun}
                isSummary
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
        <ActivityFeed refreshKey={data.asOf} onNavigate={onNavigate} />
      </Grid>
      <Text size="sm" color="secondary" role="status" className="strivon-dashboard-updated">
        {loading
          ? `Updating ${days}-day view…`
          : `Updated ${new Date(data.asOf).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · Times shown in your local timezone; chart dates in UTC`}
      </Text>

      <ReviewRunDrawer
        run={selectedRun}
        onClose={() => setSelectedRun(null)}
        onViewFindings={() => onNavigate("findings")}
      />
    </VStack>
  );
}
