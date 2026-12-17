import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Box,
  CheckCircle2,
  GitPullRequest,
  GitBranch,
  Layers,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Heading, Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, fmtCompactTokens, fmtDurationSeconds, fmtNumber, fmtPercent } from "../api.ts";
import { eventPresentation, filterActivity } from "../activity.ts";
import type { ActivityEvent, ConsoleRoute, DashboardData } from "../types.ts";

export function PanelTitle({
  title,
  description,
  icon: Glyph,
}: {
  readonly title: string;
  readonly description?: string;
  readonly icon: LucideIcon;
}) {
  return (
    <HStack gap={2} vAlign="start" className="strivon-panel-title">
      <HStack hAlign="center" vAlign="center" className="strivon-panel-icon" aria-hidden="true">
        <Icon icon={Glyph} size="md" />
      </HStack>
      <VStack gap={1}>
        <Heading level={2}>{title}</Heading>
        {description ? (
          <Text size="sm" color="secondary" className="strivon-panel-description">
            {description}
          </Text>
        ) : null}
      </VStack>
    </HStack>
  );
}

export function ReviewSummary({ data }: { readonly data: DashboardData }) {
  const k = data.kpis;
  const upper = [
    {
      label: "Completion rate",
      value: fmtPercent(k.completionRate),
      note: k.completionRate === null ? "No completed runs yet" : "Published vs terminal runs",
      icon: CheckCircle2,
    },
    {
      label: "P95 latency",
      value: fmtDurationSeconds(k.p95LatencySeconds),
      note: "Queued to published",
      icon: Zap,
    },
  ];
  const lower = [
    {
      label: "Published findings",
      value: fmtNumber(k.publishedFindings),
      note: "Inline PR comments",
      icon: Layers,
    },
    {
      label: "Active repositories",
      value: `${fmtNumber(k.activeRepositories)} / ${fmtNumber(k.enabledRepositories)}`,
      note: "Active vs enabled",
      icon: GitBranch,
    },
    {
      label: "Token usage",
      value: fmtCompactTokens(k.inputTokens + k.outputTokens),
      note: `${fmtCompactTokens(k.inputTokens)} input · ${fmtCompactTokens(k.outputTokens)} output`,
      icon: Box,
    },
  ];
  const cumulative = (key: "received" | "completed") => {
    let total = 0;
    return data.dailyReviews
      .toSorted((a, b) => a.day.localeCompare(b.day))
      .map((point) => (total += point[key]));
  };
  const received = cumulative("received"),
    completed = cumulative("completed");
  const peak = Math.max(1, ...received, ...completed);
  const area = (points: number[]) => {
    const coordinates = points.map((value, index) => ({
      x: (index / Math.max(1, points.length - 1)) * 400,
      y: 100 - (value / peak) * 92,
    }));
    return `M 0 100 L 0 ${coordinates[0]?.y ?? 100} ${coordinates
      .slice(1)
      .map((point, index) => {
        const previous = coordinates[index]!;
        const middle = (previous.x + point.x) / 2;
        return `C ${middle} ${previous.y} ${middle} ${point.y} ${point.x} ${point.y}`;
      })
      .join(" ")} L 400 100 Z`;
  };
  const metric = (item: (typeof upper)[number] | (typeof lower)[number]) => (
    <HStack key={item.label} gap={3} vAlign="start" className="strivon-summary-stat">
      <Icon icon={item.icon} size="sm" className="strivon-summary-stat-icon" />
      <VStack gap={1} className="strivon-flex-min0">
        <Text size="sm" weight="medium">
          {item.label}
        </Text>
        <Text size="3xl" weight="semibold" hasTabularNumbers className="strivon-metric-value">
          {item.value}
        </Text>
        <Text size="sm" color="secondary" className="strivon-metric-note">
          {item.note}
        </Text>
      </VStack>
    </HStack>
  );
  return (
    <Card padding={2} className="strivon-summary" aria-label="Review KPIs">
      <Grid columns={{ minWidth: 280, max: 2 }} gap={0} className="strivon-summary-layout">
        <HStack gap={4} padding={5} vAlign="start" className="strivon-summary-hero">
          <Icon icon={GitPullRequest} size="lg" color="accent" />
          <VStack gap={2} className="strivon-summary-hero-content">
            <Text weight="medium">Published reviews</Text>
            <Text weight="semibold" hasTabularNumbers className="strivon-hero-value">
              {fmtNumber(k.publishedReviews)}
            </Text>
            <Text size="sm" color="secondary" className="strivon-metric-note">
              Completed review runs
            </Text>
          </VStack>
          {received.length > 1 && peak > 1 ? (
            <svg
              viewBox="0 0 400 100"
              preserveAspectRatio="none"
              className="strivon-summary-trend"
              aria-hidden="true"
            >
              <path d={area(received)} className="strivon-summary-trend-received" />
              <path d={area(completed)} className="strivon-summary-trend-completed" />
            </svg>
          ) : null}
        </HStack>
        <VStack gap={0} className="strivon-summary-support">
          <Grid columns={{ minWidth: 140, max: 2 }} gap={0} className="strivon-summary-upper">
            {upper.map(metric)}
          </Grid>
          <Grid columns={{ minWidth: 145, max: 3 }} gap={0} className="strivon-summary-lower">
            {lower.map(metric)}
          </Grid>
        </VStack>
      </Grid>
    </Card>
  );
}

export function ActivityFeed({
  refreshKey,
  onNavigate,
}: {
  readonly refreshKey: string;
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void apiFetch<{ activity: ActivityEvent[] }>("/api/activity", { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted)
          setEvents(filterActivity(response.activity ?? [], "", "", "").slice(0, 3));
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Could not load recent events.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refreshKey, retry]);
  function openRun(runId: string) {
    const params = new URLSearchParams(window.location.search);
    params.set("logs-q", runId);
    params.delete("logs-repo");
    params.delete("logs-event");
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}?${params}${window.location.hash}`,
    );
    onNavigate("activity");
  }
  return (
    <Card padding={5} className="strivon-feed-panel">
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <PanelTitle title="Activity log" icon={Activity} />
          <Button
            label="Full logs"
            variant="ghost"
            size="sm"
            endContent={<Icon icon={ArrowRight} size="sm" />}
            onClick={() => onNavigate("activity")}
          />
        </HStack>
        {loading && !events.length ? (
          <VStack gap={4} aria-label="Loading recent events" role="status">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} height={40} width="100%" index={index} />
            ))}
          </VStack>
        ) : error ? (
          <Banner
            status="error"
            title="Couldn’t load recent events"
            description={error}
            endContent={
              <Button
                label="Retry"
                variant="secondary"
                size="sm"
                onClick={() => setRetry((value) => value + 1)}
              />
            }
          />
        ) : events.length ? (
          <VStack gap={0} className="strivon-event-feed">
            {events.map((event) => (
              <HStack key={event.id} gap={3} vAlign="start" className="strivon-feed-event">
                <HStack className="strivon-feed-dot" paddingBlockStart={0.5}>
                  <StatusDot
                    variant={eventPresentation(event.event).tone}
                    label={eventPresentation(event.event).label}
                  />
                </HStack>
                <VStack gap={1} className="strivon-feed-event-copy">
                  <Link
                    color="primary"
                    size="sm"
                    weight="medium"
                    onClick={() => openRun(event.runId)}
                  >
                    {eventPresentation(event.event).label} · {event.owner}/{event.repository} #
                    {event.prNumber}
                  </Link>
                  <Text type="code" size="sm" color="secondary">
                    {event.runId.slice(0, 12)}…
                  </Text>
                </VStack>
                <Text as="span" size="sm" color="secondary" className="strivon-feed-time">
                  {event.occurredAt
                    ? new Date(event.occurredAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "—"}
                </Text>
              </HStack>
            ))}
          </VStack>
        ) : (
          <EmptyState
            title="No activity yet"
            description="Your review lifecycle appears here when a pull request arrives."
            isCompact
          />
        )}
      </VStack>
    </Card>
  );
}
