import {
  Gauge,
  GitBranch,
  GitPullRequest,
  KeyRound,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { Token } from "@astryxdesign/core/Token";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";

export function BrandMark({
  showTag = true,
  href = "/",
}: {
  readonly showTag?: boolean;
  readonly href?: string;
}) {
  return (
    <HStack gap={2} vAlign="center">
      <Link href={href} hasUnderline={false} color="primary" className="strivon-wordmark" label="Strivon home">
        <HStack gap={2} vAlign="center">
          <img
            src="/assets/logo-owl.webp"
            alt=""
            width={32}
            height={32}
            className="strivon-owl-img"
          />
          <Text weight="semibold" size="lg">
            Strivon
          </Text>
        </HStack>
      </Link>
      {showTag ? <Token label="Self-hosted" size="sm" /> : null}
    </HStack>
  );
}

export type VitrumAsset =
  | "Gauge"
  | "GitBranch"
  | "GitPullRequest"
  | "ShieldCheck"
  | "Terminal"
  | "KeyRound";

const NAV_ICONS = {
  Gauge,
  GitBranch,
  GitPullRequest,
  ShieldCheck,
  Terminal,
  KeyRound,
} as const;

export function VitrumNavIcon({
  name,
  size = 17,
}: {
  readonly name: VitrumAsset;
  readonly size?: number;
}) {
  const Icon = NAV_ICONS[name];
  return <Icon size={size} strokeWidth={1.5} aria-hidden="true" />;
}
