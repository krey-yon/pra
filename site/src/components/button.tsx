import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost";

interface BaseActionProps {
  readonly variant?: ButtonVariant;
  readonly className?: string;
  readonly leadingIcon?: ReactNode;
  readonly trailingIcon?: ReactNode;
  readonly children: ReactNode;
}

function buildActionClassName(props: BaseActionProps): string {
  const variant = props.variant ?? "primary";
  const parts = ["btn", `btn-${variant}`];
  if (props.leadingIcon) parts.push("btn-leading");
  if (props.trailingIcon) parts.push("btn-trailing");
  if (props.className) parts.push(props.className);
  return parts.join(" ");
}

function ActionInner({
  leadingIcon,
  trailingIcon,
  children,
}: Pick<BaseActionProps, "leadingIcon" | "trailingIcon" | "children">) {
  return (
    <>
      {leadingIcon ?? null}
      <span>{children}</span>
      {trailingIcon ?? null}
    </>
  );
}

export interface ButtonLinkProps extends BaseActionProps {
  readonly href: string;
  readonly external?: boolean;
  readonly onClick?: () => void;
}

export function ButtonLink({
  href,
  external = false,
  onClick,
  variant,
  className,
  leadingIcon,
  trailingIcon,
  children,
}: ButtonLinkProps) {
  return (
    <a
      href={href}
      onClick={onClick}
      className={buildActionClassName({ variant, className, leadingIcon, trailingIcon, children })}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
    >
      <ActionInner leadingIcon={leadingIcon} trailingIcon={trailingIcon}>
        {children}
      </ActionInner>
    </a>
  );
}

export type ButtonProps = BaseActionProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">;

export function Button({
  type = "button",
  variant,
  className,
  leadingIcon,
  trailingIcon,
  children,
  ...buttonAttributes
}: ButtonProps) {
  return (
    <button
      {...buttonAttributes}
      type={type}
      className={buildActionClassName({ variant, className, leadingIcon, trailingIcon, children })}
    >
      <ActionInner leadingIcon={leadingIcon} trailingIcon={trailingIcon}>
        {children}
      </ActionInner>
    </button>
  );
}
