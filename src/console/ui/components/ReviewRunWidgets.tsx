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
import { fmtDateTime, fmtNumber, safeGithubUrl } from "../api.ts";
import type { ReviewRun } from "../types.ts";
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

export function ReviewRunDrawer({
  run,
  onClose,
  onViewFindings,
}: {
  readonly run: ReviewRun | null;
  readonly onClose: () => void;
  readonly onViewFindings?: () => void;
}) {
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
