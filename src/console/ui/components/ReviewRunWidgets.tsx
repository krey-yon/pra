import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Drawer } from "@astryxdesign/core/Drawer";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Popover } from "@astryxdesign/core/Popover";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Table, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, fmtDateTime, fmtNumber, safeGithubUrl } from "../api.ts";
import type { ReviewRun, RunTimelineEvent } from "../types.ts";
import {
  KeyValueRow,
  ResponsiveTable,
  StatusToken,
  useIsNarrowViewport,
} from "./ConsoleLayout.tsx";

interface ReviewRunRow extends Record<string, unknown> {
  id: string;
  run: ReviewRun;
}

export function ReviewRunsTable({
  runs,
  label = "Pull request runs",
  onSelectRun,
  isSummary = false,
}: {
  readonly runs: readonly ReviewRun[];
  readonly label?: string;
  readonly isSummary?: boolean;
  readonly onSelectRun: (run: ReviewRun) => void;
}) {
  const isCompact = useIsNarrowViewport(640);
  const rows: ReviewRunRow[] = runs.map((run) => ({ id: run.id, run }));
  const compactRows = (
    <VStack
      gap={0}
      className="strivon-row-list strivon-compact-reviews"
      role="region"
      aria-label={label}
    >
      {runs.map((run) => (
        <HStack key={run.id} hAlign="between" vAlign="center" wrap="wrap" gap={2} paddingBlock={3}>
          <VStack gap={0.5} hAlign="start" className="strivon-flex-min0">
            <Link
              color="primary"
              weight="semibold"
              className="strivon-wrap-anywhere"
              isStandalone
              onClick={() => onSelectRun(run)}
            >
              {run.owner}/{run.repository} #{run.prNumber}
            </Link>
            <Text size="sm" color="secondary" hasTabularNumbers>
              /{run.command} · {fmtNumber(run.findings)} findings
              {run.mergeGrade ? ` · Grade ${run.mergeGrade}` : ""}
            </Text>
          </VStack>
          <StatusToken value={run.status} size="sm" showDot appearance="soft" />
        </HStack>
      ))}
    </VStack>
  );
  if (isCompact && !isSummary) return compactRows;

  const columns: TableColumn<ReviewRunRow>[] = [
    {
      key: "pr",
      header: "Pull request",
      width: proportional(2.1, { minWidth: isSummary ? 150 : 120 }),
      renderCell: ({ run }) => (
        <VStack gap={0.5} hAlign="start">
          <Link
            color="primary"
            weight="semibold"
            className="strivon-wrap-anywhere"
            isStandalone
            onClick={() => onSelectRun(run)}
          >
            {run.owner}/{run.repository} #{run.prNumber}
          </Link>
          {!isSummary ? (
            <Text type="code" size="sm" color="secondary" hasTabularNumbers>
              {run.headSha ? run.headSha.slice(0, 10) : "Head pending"}
            </Text>
          ) : null}
        </VStack>
      ),
    },
    {
      key: "command",
      header: "Command",
      width: proportional(1, { minWidth: isSummary ? 80 : 120 }),
      renderCell: ({ run }) => (
        <HStack gap={1.5} vAlign="center" wrap="wrap">
          <Token size="sm" label={`/${run.command}`} />
          {run.mergeGrade ? <Token size="sm" label={run.mergeGrade} /> : null}
        </HStack>
      ),
    },
    {
      key: "status",
      header: "Status",
      width: proportional(1.1, { minWidth: isSummary ? 100 : 120 }),
      renderCell: ({ run }) => <StatusToken value={run.status} showDot appearance="soft" />,
    },
    {
      key: "findings",
      header: "Findings",
      width: proportional(0.65, { minWidth: isSummary ? 62 : 120 }),
      renderCell: ({ run }) => (
        <Text type="code" hasTabularNumbers>
          {fmtNumber(run.findings)}
        </Text>
      ),
    },
    {
      key: "queued",
      header: "Received",
      width: proportional(1, { minWidth: isSummary ? 80 : 120 }),
      renderCell: ({ run }) => (
        <Text size="sm" color="secondary" hasTabularNumbers>
          {isSummary && run.queuedAt
            ? new Date(run.queuedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
            : fmtDateTime(run.queuedAt)}
        </Text>
      ),
    },
  ];

  const table = (
    <Table data={rows} columns={columns} idKey="id" aria-label={label} density="compact" hasHover />
  );
  return isSummary ? (
    <VStack className="strivon-review-summary">
      <VStack className="strivon-summary-table">{table}</VStack>
      {compactRows}
    </VStack>
  ) : (
    <ResponsiveTable label={label}>{table}</ResponsiveTable>
  );
}

function stringField(payload: Record<string, unknown>, key: string, fallback = "—"): string {
  const value = payload[key];
  return typeof value === "string" || typeof value === "number" ? String(value) : fallback;
}

function numberField(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function ReviewRunDrawer({
  run,
  onClose,
  onViewFindings,
  onReplayed,
}: {
  readonly run: ReviewRun | null;
  readonly onClose: () => void;
  readonly onViewFindings?: () => void;
  readonly onReplayed?: () => void;
}) {
  const [events, setEvents] = useState<RunTimelineEvent[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState("");
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayMessage, setReplayMessage] = useState("");
  const [decisionBusy, setDecisionBusy] = useState(false);
  const runId = run?.id ?? null;

  useEffect(() => {
    if (!runId) {
      setEvents([]);
      setTimelineError("");
      return;
    }
    let cancelled = false;
    setTimelineLoading(true);
    setTimelineError("");
    void apiFetch<{ events: RunTimelineEvent[] }>(
      `/api/reviews/${encodeURIComponent(runId)}/timeline`,
    )
      .then((res) => {
        if (!cancelled) setEvents(Array.isArray(res.events) ? res.events : []);
      })
      .catch((err) => {
        if (!cancelled) {
          setEvents([]);
          setTimelineError(err instanceof Error ? err.message : "Could not load timeline.");
        }
      })
      .finally(() => {
        if (!cancelled) setTimelineLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);

  return (
    <Drawer
      isOpen={run !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      side="end"
      width="min(32rem, 100vw)"
      padding={5}
      label="Review run details"
    >
      {run ? (
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="start" gap={3}>
            <VStack gap={1} className="strivon-flex-min0">
              <Heading level={2} className="strivon-wrap-anywhere">
                {run.owner}/{run.repository} #{run.prNumber}
              </Heading>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Token size="sm" label={`/${run.command}`} />
                <StatusToken value={run.status} showDot />
              </HStack>
            </VStack>
            <Button variant="ghost" size="sm" label="Close" onClick={onClose} />
          </HStack>

          <Divider />

          <VStack gap={2}>
            <KeyValueRow label="Run ID" value={run.id} isCode />
            <KeyValueRow label="Head SHA" value={run.headSha || "Pending"} isCode />
            <KeyValueRow label="Received" value={fmtDateTime(run.queuedAt)} />
            <KeyValueRow
              label="Published"
              value={
                run.publishedAt
                  ? fmtDateTime(run.publishedAt)
                  : ["failed", "held", "superseded"].includes(run.status)
                    ? "Not published"
                    : "Awaiting publication"
              }
            />
            <KeyValueRow label="Findings" value={fmtNumber(run.findings)} />
            <KeyValueRow label="Attempts" value={fmtNumber(run.attempts ?? 0)} />
            {run.lastErrorCode ? (
              <KeyValueRow label="Last error" value={run.lastErrorCode} isCode />
            ) : null}
          </VStack>

          {run.status === "held" && run.lastErrorCode === "approval_required" ? (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button
                variant="primary"
                size="sm"
                isLoading={decisionBusy}
                label="Approve fork run"
                data-approve-run={run.id}
                onClick={() => {
                  setDecisionBusy(true);
                  setReplayMessage("");
                  void apiFetch(`/api/reviews/${encodeURIComponent(run.id)}/approve`, {
                    method: "POST",
                    body: {},
                  })
                    .then(() => {
                      setReplayMessage("Fork run approved and queued.");
                      onReplayed?.();
                    })
                    .catch((err) => {
                      setReplayMessage(
                        err instanceof Error ? err.message : "Could not approve run.",
                      );
                    })
                    .finally(() => setDecisionBusy(false));
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                isLoading={decisionBusy}
                label="Decline"
                data-decline-run={run.id}
                onClick={() => {
                  setDecisionBusy(true);
                  setReplayMessage("");
                  void apiFetch(`/api/reviews/${encodeURIComponent(run.id)}/decline`, {
                    method: "POST",
                    body: {},
                  })
                    .then(() => {
                      setReplayMessage("Fork run declined.");
                      onReplayed?.();
                    })
                    .catch((err) => {
                      setReplayMessage(
                        err instanceof Error ? err.message : "Could not decline run.",
                      );
                    })
                    .finally(() => setDecisionBusy(false));
                }}
              />
            </HStack>
          ) : null}

          {run.status === "failed" || run.status === "held" ? (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Button
                variant="secondary"
                size="sm"
                isLoading={replayBusy}
                label="Replay run"
                data-replay-run={run.id}
                onClick={() => {
                  setReplayBusy(true);
                  setReplayMessage("");
                  void apiFetch<{ replayed: boolean }>(
                    `/api/reviews/${encodeURIComponent(run.id)}/replay`,
                    { method: "POST", body: {} },
                  )
                    .then(() => {
                      setReplayMessage("Replay queued.");
                      onReplayed?.();
                    })
                    .catch((err) => {
                      setReplayMessage(
                        err instanceof Error ? err.message : "Could not replay run.",
                      );
                    })
                    .finally(() => setReplayBusy(false));
                }}
              />
              {replayMessage ? (
                <Text size="sm" color="secondary">
                  {replayMessage}
                </Text>
              ) : null}
            </HStack>
          ) : null}

          <Divider />

          <VStack gap={2}>
            <Heading level={3}>Execution trace</Heading>
            {timelineLoading ? (
              <Text size="sm" color="secondary">
                Loading timeline…
              </Text>
            ) : timelineError ? (
              <Text size="sm" color="secondary">
                {timelineError}
              </Text>
            ) : events.length === 0 ? (
              <Text size="sm" color="secondary">
                No trace events recorded for this run yet.
              </Text>
            ) : (
              <VStack gap={2}>
                {events.map((entry) => {
                  const payload = entry.payload;
                  const latency = numberField(payload, "latencyMs");
                  const isAgent = entry.event === "agent_turn";
                  const isTool = entry.event === "repo_tool_call";
                  const isVerifier = entry.event === "verifier_decision";
                  const isStage = entry.event === "stage_completed";
                  const dropped = Array.isArray(payload.droppedFindings)
                    ? (payload.droppedFindings as unknown[]).filter(
                        (item): item is Record<string, unknown> =>
                          typeof item === "object" && item !== null,
                      )
                    : [];
                  return (
                    <VStack
                      key={entry.sequence}
                      gap={0.5}
                      hAlign="start"
                      className="strivon-trace-step"
                    >
                      <HStack gap={2} vAlign="center" wrap="wrap">
                        <Token size="sm" label={entry.event.replaceAll("_", " ")} />
                        {isAgent ? (
                          <Text size="sm" hasTabularNumbers>
                            Turn {Number(payload.turn ?? 0) + 1} ·{" "}
                            {stringField(payload, "stopReason")}
                            {latency !== null ? ` · ${latency}ms` : ""} ·{" "}
                            {numberField(payload, "inputTokens") ?? "—"} in /{" "}
                            {numberField(payload, "outputTokens") ?? "—"} out
                          </Text>
                        ) : isTool ? (
                          <Text size="sm" hasTabularNumbers>
                            <Text type="code" size="sm">
                              {stringField(payload, "tool")}
                            </Text>{" "}
                            {stringField(payload, "target")} ·{" "}
                            {payload.ok === false ? "failed" : "ok"}
                            {latency !== null ? ` · ${latency}ms` : ""} ·{" "}
                            {numberField(payload, "chars") ?? 0} chars
                          </Text>
                        ) : isVerifier ? (
                          <Text size="sm" hasTabularNumbers>
                            Kept {numberField(payload, "kept") ?? 0} · dropped{" "}
                            {numberField(payload, "dropped") ?? 0}
                            {payload.degraded === true ? " · degraded (malformed JSON)" : ""}
                          </Text>
                        ) : isStage ? (
                          <Text size="sm" hasTabularNumbers>
                            {stringField(payload, "stage")}
                            {latency !== null ? ` · ${latency}ms` : ""}
                            {payload.files !== undefined
                              ? ` · ${stringField(payload, "files")} files`
                              : ""}
                            {payload.findings !== undefined
                              ? ` · ${stringField(payload, "findings")} findings`
                              : ""}
                          </Text>
                        ) : (
                          <Text size="sm" color="secondary">
                            {entry.occurredAt ? fmtDateTime(entry.occurredAt) : ""}
                          </Text>
                        )}
                      </HStack>
                      {isVerifier && dropped.length > 0 ? (
                        <VStack gap={0.5} hAlign="start">
                          {dropped.map((item, index) => (
                            <Text key={index} size="sm" color="secondary">
                              Dropped:{" "}
                              <Text type="code" size="sm">
                                {stringField(item, "path")}:{stringField(item, "line")}
                              </Text>{" "}
                              — {stringField(item, "reason", "rejected")}
                            </Text>
                          ))}
                        </VStack>
                      ) : null}
                    </VStack>
                  );
                })}
              </VStack>
            )}
          </VStack>

          {safeGithubUrl(run.githubUrl) ? (
            <Link href={safeGithubUrl(run.githubUrl)!} target="_blank" rel="noopener noreferrer">
              Open pull request on GitHub ↗
            </Link>
          ) : null}

          {onViewFindings ? (
            <>
              <Divider />
              <Button
                variant="secondary"
                label="View published findings"
                onClick={onViewFindings}
              />
            </>
          ) : null}
        </VStack>
      ) : null}
    </Drawer>
  );
}

export function DisplayLimitPopover({
  visibleCount,
  maxRows,
  max = 100,
  itemLabel = "rows",
  sliderLabel = "Visible rows",
  onChangeMaxRows,
  onResetFilters,
}: {
  readonly visibleCount: number;
  readonly maxRows: number;
  readonly max?: number;
  readonly itemLabel?: string;
  readonly sliderLabel?: string;
  readonly onChangeMaxRows: (value: number) => void;
  readonly onResetFilters?: () => void;
}) {
  return (
    <Popover
      label="Display options"
      width={280}
      padding={4}
      content={
        <VStack gap={3}>
          <Text size="sm" color="secondary">
            Show up to
          </Text>
          <SegmentedControl
            label={sliderLabel}
            size="sm"
            value={String(maxRows)}
            onChange={(value) => onChangeMaxRows(Number(value))}
          >
            {[...new Set([10, 25, 50, max])]
              .filter((value) => value <= max)
              .map((value) => (
                <SegmentedControlItem key={value} value={String(value)} label={String(value)} />
              ))}
          </SegmentedControl>
          <Text size="sm" color="secondary">
            {visibleCount} {itemLabel} currently visible
          </Text>
          {onResetFilters ? (
            <Button
              id="clear-filters"
              variant="ghost"
              size="sm"
              label="Reset all filters"
              onClick={onResetFilters}
            />
          ) : null}
        </VStack>
      }
    >
      <Button variant="secondary" size="sm" label={`Up to ${maxRows} ${itemLabel}`} />
    </Popover>
  );
}
