import { useMediaQuery } from "@astryxdesign/core/hooks";
import { useEffect, useRef, useState } from "react";
import { BarChart3, Layers, ShieldCheck } from "lucide-react";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { fmtNumber } from "../api.ts";
import type { DailyReviewPoint, QueueCount, SeverityCount } from "../types.ts";
import { StatusToken } from "./ConsoleLayout.tsx";
import { PanelTitle } from "./DashboardPanels.tsx";

export function DailyVolumeCard({
  dailyReviews,
  daysCount,
  asOf,
}: {
  readonly dailyReviews: readonly DailyReviewPoint[];
  readonly daysCount: number;
  readonly asOf: string;
}) {
  const isDesktop = useMediaQuery("(min-width: 64rem)");
  const chartRef = useRef<SVGSVGElement>(null);
  const [chartWidth, setChartWidth] = useState(620);
  const [activeDay, setActiveDay] = useState<number | null>(null);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setChartWidth(entry.contentRect.width);
    });
    observer.observe(chart);
    return () => observer.disconnect();
  }, [dailyReviews.length]);
  useEffect(() => setActiveDay(null), [daysCount, asOf]);
  const byDay = new Map(dailyReviews.map((point) => [point.day, point]));
  const anchor = new Date(asOf || Date.now());
  const series = Array.from({ length: daysCount }, (_, index) => {
    const date = new Date(anchor);
    date.setUTCDate(date.getUTCDate() - daysCount + 1 + index);
    const day = date.toISOString().slice(0, 10);
    return { day, received: 0, completed: 0, ...byDay.get(day) };
  });
  const totalReceived = series.reduce((sum, point) => sum + point.received, 0);
  const totalCompleted = series.reduce((sum, point) => sum + point.completed, 0);
  const maxValue = Math.max(1, ...series.map((point) => Math.max(point.received, point.completed)));
  const yTop = Math.ceil(maxValue / 5) * 5 || 5;
  const tickStep = yTop <= 10 ? (isDesktop ? 2 : 1) : Math.ceil(yTop / (isDesktop ? 20 : 30)) * 5;
  const width = Math.max(260, chartWidth),
    height = isDesktop ? 150 : 260;
  const left = 32,
    right = width - 12,
    top = 16,
    bottom = height - 32;
  const slot = (right - left) / series.length;
  const barWidth = Math.max(2, Math.min(24, (slot - 8) / 2));
  const dateLabel = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
      month: "short",
      day: "2-digit",
      timeZone: "UTC",
    });
  const selected = activeDay === null ? null : series[activeDay];
  const selectedX = activeDay === null ? 0 : left + activeDay * slot + slot / 2;
  const tooltipWidth = 150,
    tooltipX = Math.min(right - tooltipWidth, Math.max(left, selectedX - tooltipWidth / 2));
  return (
    <Card padding={5} className="strivon-volume-card">
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="start" wrap="wrap" gap={3}>
          <PanelTitle
            title="Daily review volume"
            description="Received and completed reviews over time."
            icon={BarChart3}
          />
          <HStack gap={3} vAlign="center" wrap="wrap" className="strivon-chart-legend">
            <HStack gap={1.5} vAlign="center">
              <Text className="strivon-swatch strivon-swatch-received" aria-hidden="true">
                {" "}
              </Text>
              <Text size="sm" color="secondary" hasTabularNumbers>
                Received ({fmtNumber(totalReceived)})
              </Text>
            </HStack>
            <HStack gap={1.5} vAlign="center">
              <Text className="strivon-swatch strivon-swatch-completed" aria-hidden="true">
                {" "}
              </Text>
              <Text size="sm" color="secondary" hasTabularNumbers>
                Completed ({fmtNumber(totalCompleted)})
              </Text>
            </HStack>
          </HStack>
        </HStack>
        {dailyReviews.length ? (
          <svg
            ref={chartRef}
            viewBox={`0 0 ${width} ${height}`}
            className="strivon-volume-svg"
            role="group"
            aria-label={`Daily received and completed reviews for the last ${daysCount} days. Focus a day for details.`}
            onPointerLeave={(event) => {
              if (!event.currentTarget.contains(document.activeElement)) setActiveDay(null);
            }}
          >
            <title>Daily review volume · UTC</title>
            {Array.from(
              { length: Math.floor(yTop / tickStep) + 1 },
              (_, index) => (index * tickStep) / yTop,
            ).map((tick) => {
              const y = bottom - tick * (bottom - top);
              return (
                <g key={tick}>
                  <line
                    x1={left}
                    y1={y}
                    x2={right}
                    y2={y}
                    className={tick === 0 ? "strivon-axis-line" : "strivon-grid-line"}
                  />
                  <text x={0} y={y + 4} className="strivon-axis-label">
                    {Math.round(tick * yTop)}
                  </text>
                </g>
              );
            })}
            {series.map((point, index) => {
              const x = left + index * slot + Math.max(1, (slot - barWidth * 2 - 3) / 2);
              const receivedHeight = (point.received / yTop) * (bottom - top),
                completedHeight = (point.completed / yTop) * (bottom - top);
              const showLabel =
                series.length <= 7 ||
                index === 0 ||
                index === series.length - 1 ||
                index % (width < 400 ? 10 : 5) === 0;
              return (
                <g
                  key={point.day}
                  tabIndex={0}
                  role="img"
                  aria-label={`${dateLabel(point.day)}: ${point.received} received, ${point.completed} completed`}
                  onFocus={() => setActiveDay(index)}
                  onBlur={() => setActiveDay(null)}
                  onPointerEnter={() => setActiveDay(index)}
                  onClick={() => setActiveDay(index)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setActiveDay(null);
                    if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
                      event.preventDefault();
                      const next = Math.max(
                        0,
                        Math.min(series.length - 1, index + (event.key === "ArrowRight" ? 1 : -1)),
                      );
                      chartRef.current
                        ?.querySelectorAll<SVGGElement>('[tabindex="0"]')
                        [next]?.focus();
                    }
                  }}
                >
                  <rect
                    x={left + index * slot}
                    y={top}
                    width={slot}
                    height={bottom - top + 24}
                    className="strivon-chart-hit"
                  />
                  <rect
                    x={x}
                    y={bottom - receivedHeight}
                    width={barWidth}
                    height={receivedHeight}
                    rx={3}
                    className="strivon-bar-received"
                  />
                  <rect
                    x={x + barWidth + 3}
                    y={bottom - completedHeight}
                    width={barWidth}
                    height={completedHeight}
                    rx={3}
                    className="strivon-bar-completed"
                  />
                  {showLabel ? (
                    <text
                      x={left + index * slot + slot / 2}
                      y={height - 8}
                      textAnchor="middle"
                      className={`strivon-axis-label ${activeDay === index ? "strivon-axis-label-active" : ""}`}
                    >
                      {width < 400 ? point.day.slice(8) : dateLabel(point.day)}
                    </text>
                  ) : null}
                </g>
              );
            })}
            {selected ? (
              <g className="strivon-chart-tooltip" aria-hidden="true" pointerEvents="none">
                <line
                  x1={selectedX}
                  y1={top}
                  x2={selectedX}
                  y2={bottom}
                  className="strivon-chart-guide"
                />
                <rect
                  x={tooltipX}
                  y={top}
                  width={tooltipWidth}
                  height={87}
                  rx={10}
                  className="strivon-chart-tooltip-bg"
                />
                <text x={tooltipX + 12} y={top + 21} className="strivon-tooltip-title">
                  {dateLabel(selected.day)}
                </text>
                <circle cx={tooltipX + 15} cy={top + 43} r={4} className="strivon-bar-received" />
                <text x={tooltipX + 26} y={top + 47} className="strivon-tooltip-text">
                  Received
                </text>
                <text
                  x={tooltipX + tooltipWidth - 12}
                  y={top + 47}
                  textAnchor="end"
                  className="strivon-tooltip-text"
                >
                  {selected.received}
                </text>
                <circle cx={tooltipX + 15} cy={top + 65} r={4} className="strivon-bar-completed" />
                <text x={tooltipX + 26} y={top + 69} className="strivon-tooltip-text">
                  Completed
                </text>
                <text
                  x={tooltipX + tooltipWidth - 12}
                  y={top + 69}
                  textAnchor="end"
                  className="strivon-tooltip-text"
                >
                  {selected.completed}
                </text>
              </g>
            ) : null}
          </svg>
        ) : (
          <EmptyState
            title="No reviews in this window"
            description="Daily review volume appears once a pull request is received."
            isCompact
          />
        )}
      </VStack>
    </Card>
  );
}

const SEVERITIES = [
  { key: "high", label: "High severity", className: "strivon-sev-high" },
  { key: "medium", label: "Medium severity", className: "strivon-sev-medium" },
  { key: "low", label: "Low severity", className: "strivon-sev-low" },
] as const;

export function SeverityAndQueueStack({
  severityDistribution,
  queue,
}: {
  readonly severityDistribution: readonly SeverityCount[];
  readonly queue: readonly QueueCount[];
}) {
  const counts = new Map(
    severityDistribution.map((severity) => [severity.severity, severity.count]),
  );
  const total = SEVERITIES.reduce((sum, item) => sum + (counts.get(item.key) ?? 0), 0);
  const circumference = 2 * Math.PI * 60;
  let offset = 0;
  const segments = SEVERITIES.map((item) => {
    const count = counts.get(item.key) ?? 0,
      length = total ? (count / total) * circumference : 0;
    const segment = { ...item, count, length, offset };
    offset += length;
    return segment;
  });
  const countQueue = (keys: readonly string[]) =>
    queue.filter((item) => keys.includes(item.status)).reduce((sum, item) => sum + item.count, 0);
  const queueItems = [
    { label: "Queued", count: countQueue(["queued"]) },
    { label: "Running", count: countQueue(["running", "in_progress"]) },
    { label: "Publishing", count: countQueue(["prepared", "publishing", "reconciling"]) },
    { label: "Held", count: countQueue(["held"]) },
  ];
  const activeTotal = queueItems.reduce((sum, item) => sum + item.count, 0);
  return (
    <VStack gap={4} className="strivon-dashboard-side">
      <Card padding={5} className="strivon-severity-panel">
        <VStack gap={3}>
          <PanelTitle
            title="Finding severity"
            description={`${fmtNumber(total)} published in window`}
            icon={ShieldCheck}
          />
          <HStack gap={4} vAlign="center" className="strivon-severity-body">
            <svg
              viewBox="0 0 160 160"
              className="strivon-donut"
              role="img"
              aria-label={`${total} findings: ${segments.map((segment) => `${segment.count} ${segment.key}`).join(", ")}`}
            >
              <circle
                cx={80}
                cy={80}
                r={60}
                fill="none"
                strokeWidth={20}
                className="strivon-donut-track"
              />
              {segments
                .filter((segment) => segment.count > 0)
                .map((segment) => (
                  <circle
                    key={segment.key}
                    cx={80}
                    cy={80}
                    r={60}
                    fill="none"
                    strokeWidth={20}
                    strokeDasharray={`${Math.max(0, segment.length - 2)} ${circumference}`}
                    strokeDashoffset={-segment.offset}
                    transform="rotate(-90 80 80)"
                    className={segment.className}
                  >
                    <title>
                      {segment.label}: {segment.count}
                    </title>
                  </circle>
                ))}
              <text x={80} y={78} textAnchor="middle" className="strivon-donut-number">
                {fmtNumber(total)}
              </text>
              <text x={80} y={100} textAnchor="middle" className="strivon-donut-label">
                findings
              </text>
            </svg>
            <VStack gap={0} className="strivon-severity-legend">
              {segments.map((item) => (
                <HStack key={item.key} gap={2} vAlign="center" className="strivon-severity-row">
                  <StatusToken value={item.key} label={item.label} />
                  <Text size="sm" color="secondary" hasTabularNumbers>
                    {total ? Math.round((item.count / total) * 100) : 0}%
                  </Text>
                  <Text size="sm" weight="semibold" hasTabularNumbers>
                    {fmtNumber(item.count)}
                  </Text>
                </HStack>
              ))}
            </VStack>
          </HStack>
        </VStack>
      </Card>
      <Card padding={3} aria-label="Active review queue" className="strivon-queue-panel">
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            <PanelTitle title="Active queue" icon={Layers} />
            <StatusToken
              value={activeTotal > 0 ? "warning" : "success"}
              label={activeTotal > 0 ? `${activeTotal} in flight` : "Idle"}
            />
          </HStack>
          <Grid columns={{ minWidth: 56, max: 4 }} gap={2} className="strivon-queue-grid">
            {queueItems.map((item) => (
              <VStack
                key={item.label}
                gap={1}
                padding={2}
                className={`strivon-queue-cell ${item.label === "Running" && item.count > 0 ? "strivon-queue-cell-active" : ""}`}
              >
                <Text size="sm" color="secondary">
                  {item.label}
                </Text>
                <Text
                  size="xl"
                  weight="semibold"
                  hasTabularNumbers
                  color={item.label === "Running" && item.count > 0 ? "accent" : "primary"}
                >
                  {fmtNumber(item.count)}
                </Text>
              </VStack>
            ))}
          </Grid>
        </VStack>
      </Card>
    </VStack>
  );
}
