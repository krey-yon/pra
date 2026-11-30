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
      { href: "/#pricing", label: "Cost structure" },
    ],
  },
  {
    title: "Resources",
    links: [
      { href: "/docs", label: "Documentation" },
      { href: "/#usage", label: "Installation" },
      { href: "/#faq", label: "Deployment FAQ" },
      { href: "/#compare", label: "Compare tools" },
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
              An agentic review worker on your side.
              <br />
              Running on servers and keys you control.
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
              Verified inline comments.
              <br />
              Persistent repo memory. Zero seat fees.
            </p>
            <Link href="/#usage">
              Deploy self-hosted <ArrowUpRight className="size-3.5" />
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
          <span>&copy; 2026 {PRODUCT_NAME}</span>
          <span>BUILT FOR GITHUB · POSTGRES + CADDY · BYOK</span>
          <a href="#main-content">
            Back to top <ArrowUpRight className="size-3.5" />
          </a>
        </div>
      </div>
    </footer>
  );
}
