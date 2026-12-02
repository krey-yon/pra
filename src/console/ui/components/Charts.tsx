import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { fmtNumber } from "../api.ts";
import type { DailyReviewPoint, QueueCount, SeverityCount } from "../types.ts";
import { StatusToken } from "./ConsoleLayout.tsx";

export function DailyVolumeCard({
  dailyReviews,
  daysCount,
  asOf,
}: {
  readonly dailyReviews: readonly DailyReviewPoint[];
  readonly daysCount: number;
  readonly asOf: string;
}) {
  const byDay = new Map(dailyReviews.map((d) => [d.day, d]));
  const anchor = new Date(asOf || Date.now());
  const series = Array.from({ length: daysCount }, (_, i) => {
    const d = new Date(anchor);
    d.setUTCDate(d.getUTCDate() - daysCount + 1 + i);
    const day = d.toISOString().slice(0, 10);
    return { day, received: 0, completed: 0, ...byDay.get(day) };
  });

  const totalReceived = series.reduce((sum, p) => sum + p.received, 0);
  const totalCompleted = series.reduce((sum, p) => sum + p.completed, 0);
  const maxVal = Math.max(1, ...series.map((p) => Math.max(p.received, p.completed)));
  const yTop = Math.ceil(maxVal / 5) * 5 || 5;
  const chartW = 620;
  const chartH = 168;
  const plotLeft = 28;
  const plotRight = 608;
  const plotTop = 12;
  const plotBottom = 140;
  const plotH = plotBottom - plotTop;
  const slotW = (plotRight - plotLeft) / series.length;
  const barW = Math.max(4, Math.min(16, (slotW - 6) / 2));

  return (
    <Card padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="start" wrap="wrap" gap={3}>
          <VStack gap={0.5}>
            <HStack gap={2} vAlign="center">
              <Heading level={2}>
                Daily review volume
              </Heading>
              <Token label={`UTC · ${daysCount}d`} size="sm" />
            </HStack>
            <Text size="sm" color="secondary">
              Incoming webhook review triggers vs completed reviews.
            </Text>
          </VStack>
          <HStack gap={4} vAlign="center">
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
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="strivon-volume-svg"
            role="img"
            aria-label={`Daily received and completed reviews for the last ${daysCount} days`}
          >
            <title>Daily review volume</title>
            {[0, 0.5, 1].map((tick) => {
              const y = plotBottom - tick * plotH;
              const val = Math.round(tick * yTop);
              return (
                <g key={tick}>
                  <line
                    x1={plotLeft}
                    y1={y}
                    x2={plotRight}
                    y2={y}
                    className={tick === 0 ? "strivon-axis-line" : "strivon-grid-line"}
                  />
                  <text x={0} y={y + 4} className="strivon-axis-label">
                    {val}
                  </text>
                </g>
              );
            })}

            {series.map((point, idx) => {
              const groupX = plotLeft + idx * slotW + Math.max(1, (slotW - barW * 2 - 2) / 2);
              const hRec = (point.received / yTop) * plotH;
              const hComp = (point.completed / yTop) * plotH;
              const showLabel =
                series.length <= 7 ||
                idx === 0 ||
                idx === series.length - 1 ||
                idx % 5 === 0;
              return (
                <g key={point.day}>
                  <title>{`${point.day}: ${point.received} received, ${point.completed} completed`}</title>
                  <rect
                    x={groupX}
                    y={plotBottom - hRec}
                    width={barW}
                    height={Math.max(point.received > 0 ? 2 : 0, hRec)}
                    rx={2}
                    className="strivon-bar-received"
                  />
                  <rect
                    x={groupX + barW + 2}
                    y={plotBottom - hComp}
                    width={barW}
                    height={Math.max(point.completed > 0 ? 2 : 0, hComp)}
                    rx={2}
                    className="strivon-bar-completed"
                  />
                  {showLabel ? (
                    <text
                      x={groupX + barW}
                      y={160}
                      textAnchor="middle"
                      className="strivon-axis-label"
                    >
                      {point.day.slice(5)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        ) : (
          <EmptyState
            title="No reviews in this window"
            description="Daily review volume appears once the first pull request run finishes."
            isCompact
          />
        )}
      </VStack>
    </Card>
  );
}

const SEVERITY_META = [
  {
    key: "high",
    label: "High severity",
    hint: "Security & correctness risks",
    variant: "error" as const,
    barClass: "strivon-sev-high",
  },
  {
    key: "medium",
    label: "Medium severity",
    hint: "Logic & edge cases",
    variant: "warning" as const,
    barClass: "strivon-sev-medium",
  },
  {
    key: "low",
    label: "Low severity",
    hint: "Maintainability & clarity",
    variant: "neutral" as const,
    barClass: "strivon-sev-low",
  },
] as const;

export function SeverityAndQueueStack({
  severityDistribution,
  queue,
}: {
  readonly severityDistribution: readonly SeverityCount[];
  readonly queue: readonly QueueCount[];
}) {
  const counts = new Map(severityDistribution.map((s) => [s.severity, s.count]));
  const totalFindings = SEVERITY_META.reduce((sum, m) => sum + (counts.get(m.key) ?? 0), 0);

  const countQueue = (keys: readonly string[]) =>
    queue.filter((q) => keys.includes(q.status)).reduce((sum, q) => sum + q.count, 0);

  const queueItems = [
    { label: "Queued", count: countQueue(["queued"]), accent: false },
    { label: "Running", count: countQueue(["running"]), accent: true },
    { label: "Publishing", count: countQueue(["prepared", "publishing", "reconciling"]), accent: false },
    { label: "Held", count: countQueue(["held"]), accent: false },
  ] as const;

  const activeTotal = queueItems.reduce((sum, q) => sum + q.count, 0);

  return (
    <VStack gap={4}>
      <Card padding={5}>
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center">
            <VStack gap={0.5}>
              <Heading level={2}>
                Finding severity
              </Heading>
              <Text size="sm" color="secondary" hasTabularNumbers>
                {fmtNumber(totalFindings)} published in window
              </Text>
            </VStack>
          </HStack>

          <HStack gap={0.5} className="strivon-sev-track" aria-hidden="true">
            {totalFindings > 0 ? (
              SEVERITY_META.map((item) => {
                const n = counts.get(item.key) ?? 0;
                if (!n) return null;
                return (
                  <Text
                    key={item.key}
                    className={`strivon-sev-segment ${item.barClass}`}
                    style={{ width: `${(n / totalFindings) * 100}%` }}
                  >
                    {" "}
                  </Text>
                );
              })
            ) : (
              <Text className="strivon-sev-segment strivon-sev-empty" style={{ width: "100%" }}>
                {" "}
              </Text>
            )}
          </HStack>

          <VStack gap={2}>
            {SEVERITY_META.map((item) => {
              const count = counts.get(item.key) ?? 0;
              const pct = totalFindings > 0 ? Math.round((count / totalFindings) * 100) : 0;
              return (
                <HStack key={item.key} hAlign="between" vAlign="center" paddingBlock={1}>
                  <VStack gap={0.5}>
                    <HStack gap={2} vAlign="center">
                      <StatusToken value={item.key} label={item.label} size="sm" />
                      <Text size="sm" color="secondary" hasTabularNumbers>
                        {pct}%
                      </Text>
                    </HStack>
                    <Text size="sm" color="secondary">
                      {item.hint}
                    </Text>
                  </VStack>
                  <Text type="code" weight="semibold" hasTabularNumbers>
                    {fmtNumber(count)}
                  </Text>
                </HStack>
              );
            })}
          </VStack>
        </VStack>
      </Card>

      <Card padding={5} aria-label="Active review queue">
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center">
            <Heading level={2}>
              Active queue
            </Heading>
            <StatusToken
              value={activeTotal > 0 ? "warning" : "success"}
              label={activeTotal > 0 ? `${activeTotal} in flight` : "Idle"}
              size="sm"
            />
          </HStack>
          <Divider />
          <Grid columns={{ minWidth: 72, max: 4, repeat: "fit" }} gap={2}>
            {queueItems.map((q) => (
              <VStack key={q.label} gap={0.5} padding={2} className="strivon-queue-cell">
                <Text size="sm" color="secondary">
                  {q.label}
                </Text>
                <Text
                  type="code"
                  size="lg"
                  weight="semibold"
                  color={q.accent && q.count > 0 ? "accent" : "primary"}
                  hasTabularNumbers
                >
                  {fmtNumber(q.count)}
                </Text>
              </VStack>
            ))}
          </Grid>
        </VStack>
      </Card>
    </VStack>
  );
}
