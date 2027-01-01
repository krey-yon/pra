import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "@/components/vitrum-icons";
import { DitherField } from "@/components/dither-field";
import { PRODUCT_NAME } from "@/lib/content";

const GROUPS = [
  {
    title: "Product",
    links: [
      { href: "/#features", label: "Execution pipeline" },
      { href: "/#examples", label: "Slash commands" },
      { href: "/#pricing", label: "Cost & license" },
      { href: "/#compare", label: "Compare tools" },
    ],
  },
  {
    title: "Resources",
    links: [
      { href: "/docs", label: "Documentation" },
      { href: "/docs#action-cli", label: "GitHub Action & CLI" },
      { href: "/docs#policy", label: "Policy (.strivon.yml)" },
      { href: "https://github.com/krey-yon/pra", label: "GitHub" },
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
] as const;

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-grid">
          <div className="footer-about">
            <Link href="/" className="footer-brand" aria-label={`${PRODUCT_NAME} home`}>
              <Image
                src="/logo-owl.webp"
                alt=""
                width={34}
                height={34}
                className="size-8.5 shrink-0 object-contain"
              />
              <span>{PRODUCT_NAME}</span>
            </Link>
            <p>
              Open-source (ISC) agentic PR reviewer.
              <br />
              Action, CLI, or self-hosted on keys you own.
            </p>
            <a className="footer-contact" href="mailto:hello@strivon.dev">
              hello@strivon.dev <ArrowUpRight className="size-3.5" />
            </a>
          </div>

          {GROUPS.map((group) => (
            <nav key={group.title} aria-label={`Footer ${group.title}`}>
              <h3>{group.title}</h3>
              <ul>
                {group.links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="footer-note">
            <ArrowUpRight className="footer-note-mark" />
            <p>
              Verified inline comments &amp; SARIF.
              <br />
              Repo memory. Zero seat fees. No AGPL.
            </p>
            <Link href="/#usage">
              Get started <ArrowUpRight className="size-3.5" />
            </Link>
          </div>
        </div>

        <div className="footer-signature" aria-hidden="true">
          <DitherField variant="fold" className="footer-dither" />
          <div className="footer-wordmark">
            strivon<span>_</span>
          </div>
          <span className="footer-signoff">
            A LITTLE MORE CONFIDENCE
            <br />
            IN EVERY COMMIT.
          </span>
        </div>

        <div className="footer-bottom">
          <span>&copy; 2026–2027 {PRODUCT_NAME} · ISC LICENSE</span>
          <span>GITHUB &amp; GHES · ACTION / CLI / POSTGRES + CADDY · BYOK</span>
          <a href="#main-content">
            Back to top <ArrowUpRight className="size-3.5" />
          </a>
        </div>
      </div>
    </footer>
  );
}
