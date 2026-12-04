import { useEffect, useState, type ReactNode } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Code } from "@astryxdesign/core/Code";
import { HStack } from "@astryxdesign/core/HStack";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Heading, Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

export function PageHeader({
  title,
  description,
  actions,
}: {
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode;
}) {
  return (
    <HStack hAlign="between" vAlign="end" wrap="wrap" gap={4} className="strivon-page-header">
      <VStack gap={2} className="strivon-page-intro">
        <Heading level={1} type="display-3" tabIndex={-1} id="page-title">
          {title}
        </Heading>
        <Text color="secondary">{description}</Text>
      </VStack>
      {actions ? (
        <HStack gap={2} vAlign="center" wrap="wrap">
          {actions}
        </HStack>
      ) : null}
    </HStack>
  );
}

export function AsyncPageState({
  loading,
  error,
  errorTitle = "Couldn’t load view",
  loadingLabel = "Loading…",
  onRetry,
}: {
  readonly loading: boolean;
  readonly error: string;
  readonly errorTitle?: string;
  readonly loadingLabel?: string;
  readonly onRetry?: () => void;
}) {
  if (loading) {
    return (
      <Card padding={5}>
        <VStack gap={3} role="status" aria-label={loadingLabel}>
          <Skeleton height={24} width="35%" index={0} />
          <Skeleton height={16} width="65%" index={1} />
          <Skeleton height={140} width="100%" index={2} />
        </VStack>
      </Card>
    );
  }
  if (error) {
    return (
      <Banner
        status="error"
        title={errorTitle}
        description={error}
        endContent={
          onRetry ? (
            <Button variant="secondary" size="sm" label="Try again" onClick={onRetry} />
          ) : undefined
        }
      />
    );
  }
  return null;
}

type StatusVariant = "success" | "warning" | "error" | "accent" | "neutral";
const STATUS_VARIANTS: Record<string, StatusVariant> = {
  success: "success",
  completed: "success",
  acknowledged: "success",
  published: "success",
  enabled: "success",
  verified: "success",
  active: "success",
  failed: "error",
  high: "error",
  running: "accent",
  in_progress: "accent",
  prepared: "accent",
  publishing: "accent",
  warning: "warning",
  unverified: "warning",
  reconciling: "warning",
  medium: "warning",
  held: "warning",
  unknown: "warning",
};

export function StatusToken({
  value,
  label,
  size = "sm",
  showDot: _showDot = false,
  appearance = "plain",
}: {
  readonly value: string;
  readonly label?: string;
  readonly size?: "sm" | "md";
  readonly showDot?: boolean;
  readonly appearance?: "plain" | "soft";
}) {
  const key = value.toLowerCase();
  const variant = STATUS_VARIANTS[key] ?? "neutral";
  const text = label ?? value.replaceAll("_", " ");
  return (
    <HStack
      gap={1.5}
      vAlign="center"
      className={`strivon-status strivon-status-${variant} strivon-status-${appearance}`}
    >
      <StatusDot variant={variant} label={text} />
      <Text size={size === "md" ? "base" : "sm"} weight="medium" className="strivon-status-label">
        {text.charAt(0).toUpperCase() + text.slice(1)}
      </Text>
    </HStack>
  );
}

export function KeyValueRow({
  label,
  value,
  isCode = false,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly isCode?: boolean;
}) {
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <Text size="sm" color="secondary">
        {label}
      </Text>
      {isCode && typeof value === "string" ? (
        <Code className="strivon-wrap-anywhere">{value}</Code>
      ) : typeof value === "string" || typeof value === "number" ? (
        <Text size="sm" hasTabularNumbers className="strivon-wrap-anywhere">
          {value}
        </Text>
      ) : (
        value
      )}
    </HStack>
  );
}

export function useIsNarrowViewport(maxWidthPx = 640): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(`(max-width: ${maxWidthPx}px)`).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(max-width: ${maxWidthPx}px)`);
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [maxWidthPx]);

  return narrow;
}

export function ResponsiveTable({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <VStack
      width="100%"
      role="region"
      aria-label={label}
      tabIndex={0}
      className="strivon-table-region"
    >
      {children}
    </VStack>
  );
}
