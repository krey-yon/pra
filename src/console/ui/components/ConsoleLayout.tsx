import { useEffect, useState, type ReactNode } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Code } from "@astryxdesign/core/Code";
import { HStack } from "@astryxdesign/core/HStack";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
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
    <HStack hAlign="between" vAlign="end" wrap="wrap" gap={4}>
      <VStack gap={0.5}>
        <Heading level={1} type="display-3">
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

type TokenColor =
  | "default"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "cyan"
  | "blue"
  | "purple"
  | "pink"
  | "gray";

const STATUS_COLORS: Record<
  string,
  { color: TokenColor; dot?: "success" | "warning" | "error" | "accent" | "neutral" }
> = {
  completed: { color: "green", dot: "success" },
  acknowledged: { color: "green", dot: "success" },
  published: { color: "green", dot: "success" },
  enabled: { color: "green", dot: "success" },
  verified: { color: "green", dot: "success" },
  active: { color: "green", dot: "success" },
  failed: { color: "red", dot: "error" },
  high: { color: "red", dot: "error" },
  running: { color: "orange", dot: "accent" },
  in_progress: { color: "orange", dot: "accent" },
  medium: { color: "yellow", dot: "warning" },
  held: { color: "yellow", dot: "warning" },
  unknown: { color: "yellow", dot: "warning" },
  queued: { color: "gray", dot: "neutral" },
  pending: { color: "gray", dot: "neutral" },
  superseded: { color: "gray" },
  disabled: { color: "gray" },
  low: { color: "gray" },
};

export function StatusToken({
  value,
  label,
  size = "sm",
  showDot = false,
}: {
  readonly value: string;
  readonly label?: string;
  readonly size?: "sm" | "md";
  readonly showDot?: boolean;
}) {
  const key = value.toLowerCase();
  const meta = STATUS_COLORS[key] ?? { color: "default" as TokenColor };
  const text = label ?? value.replaceAll("_", " ");
  return (
    <Token
      size={size}
      color={meta.color}
      label={text}
      icon={showDot && meta.dot ? <StatusDot variant={meta.dot} label={text} /> : undefined}
    />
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
    <VStack width="100%" role="region" aria-label={label}>
      {children}
    </VStack>
  );
}
