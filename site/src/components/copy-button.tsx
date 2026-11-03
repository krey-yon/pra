"use client";

import { Check, Copy } from "@/components/vitrum-icons";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/button";

type CopyButtonProps = {
  readonly text: string;
  readonly label: string;
  readonly variant?: "primary" | "secondary" | "ghost";
  readonly iconAfter?: boolean;
  readonly prefix?: ReactNode;
};

export function CopyButton({
  text,
  label,
  variant = "secondary",
  iconAfter = false,
  prefix,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const onClick = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const icon = copied ? <Check className="size-4" /> : <Copy className="size-4" />;

  return (
    <Button
      variant={variant}
      onClick={onClick}
      leadingIcon={iconAfter ? prefix : icon}
      trailingIcon={iconAfter ? icon : undefined}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}
