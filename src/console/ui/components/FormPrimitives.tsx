import { Banner } from "@astryxdesign/core/Banner";
import { Selector, type SelectorOptionData } from "@astryxdesign/core/Selector";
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
  readonly description?: string;
}

export function SelectorField({
  id,
  name,
  label,
  value,
  options,
  description,
  placeholder,
  hasSearch = false,
  hasClear = false,
  isRequired,
  isDisabled,
  isLabelHidden,
  size = "md",
  onChange,
}: {
  readonly id: string;
  readonly name?: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly SelectChoice[];
  readonly description?: string;
  readonly placeholder?: string;
  readonly hasSearch?: boolean;
  readonly hasClear?: boolean;
  readonly isRequired?: boolean;
  readonly isDisabled?: boolean;
  readonly isLabelHidden?: boolean;
  readonly size?: "sm" | "md" | "lg";
  readonly onChange: (value: string) => void;
}) {
  const selectorOptions: SelectorOptionData[] = options.map((opt) => ({
    value: opt.value,
    label: opt.label,
    ...(opt.description ? { description: opt.description } : {}),
  }));

  return (
    <VStack gap={0.5} width="100%">
      {hasClear ? (
        <Selector
          label={label}
          options={selectorOptions}
          value={value || null}
          onChange={(next) => onChange(next ?? "")}
          hasSearch={hasSearch}
          hasClear
          placeholder={placeholder ?? "Select…"}
          description={description}
          isRequired={isRequired}
          isDisabled={isDisabled}
          isLabelHidden={isLabelHidden}
          size={size}
          width="100%"
        />
      ) : (
        <Selector
          label={label}
          options={selectorOptions}
          value={value || undefined}
          onChange={(next) => onChange(next ?? "")}
          hasSearch={hasSearch}
          placeholder={placeholder ?? "Select…"}
          description={description}
          isRequired={isRequired}
          isDisabled={isDisabled}
          isLabelHidden={isLabelHidden}
          size={size}
          width="100%"
        />
      )}
      <input type="hidden" id={id} name={name ?? id} value={value} readOnly />
    </VStack>
  );
}
