import type { ChangeEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

export function FormMessage({
  id = "form-error",
  message,
  kind = "error",
}: {
  readonly id?: string;
  readonly message: string;
  readonly kind?: "error" | "success";
}) {
  if (!message) {
    return (
      <Text id={id} as="p" size="sm" role="alert" tabIndex={-1} className="strivon-msg-empty">
        {""}
      </Text>
    );
  }
  return (
    <Banner
      status={kind === "success" ? "success" : "error"}
      collapsible={false}
      title={
        <Text
          id={id}
          role="alert"
          tabIndex={-1}
          className={kind === "success" ? "success" : undefined}
        >
          {message}
        </Text>
      }
      container="card"
    />
  );
}

export function InlineStatusMessage({
  id,
  message,
  kind,
}: {
  readonly id: string;
  readonly message: string;
  readonly kind: "error" | "success" | "idle";
}) {
  if (kind === "idle" || !message) {
    return (
      <Text id={id} as="p" size="sm" role="alert" tabIndex={-1} className="strivon-msg-empty">
        {""}
      </Text>
    );
  }
  return (
    <Banner
      status={kind === "success" ? "success" : "error"}
      collapsible={false}
      title={
        <Text
          id={id}
          role="alert"
          tabIndex={-1}
          className={kind === "success" ? "success" : undefined}
        >
          {message}
        </Text>
      }
      container="card"
    />
  );
}

export interface SelectChoice {
  readonly value: string;
  readonly label: string;
}

export function NativeSelectField({
  id,
  name,
  label,
  value,
  options,
  description,
  isRequired,
  isDisabled,
  onChange,
}: {
  readonly id: string;
  readonly name?: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly SelectChoice[];
  readonly description?: string;
  readonly isRequired?: boolean;
  readonly isDisabled?: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <VStack gap={1}>
      <label htmlFor={id} className="strivon-select-label">
        <Text size="sm" weight="medium">
          {label}
        </Text>
      </label>
      <select
        id={id}
        name={name ?? id}
        value={value}
        required={isRequired}
        disabled={isDisabled}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => onChange(event.currentTarget.value)}
        className="strivon-native-select"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {description ? (
        <Text size="sm" color="secondary">
          {description}
        </Text>
      ) : null}
    </VStack>
  );
}
