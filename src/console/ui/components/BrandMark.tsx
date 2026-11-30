import { Badge } from "@astryxdesign/core/Badge";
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
      {showTag ? <Badge variant="neutral" label="Self-hosted" /> : null}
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

export function VitrumNavIcon({
  name,
  size = 18,
}: {
  readonly name: VitrumAsset;
  readonly size?: number;
}) {
  return (
    <img
      src={`/assets/${name}.webp`}
      alt=""
      width={size}
      height={size}
      aria-hidden="true"
      className="strivon-nav-icon"
    />
  );
}
