import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "@/components/vitrum-icons";
import { DitherField } from "@/components/dither-field";
import { PRODUCT_NAME } from "@/lib/content";

const GROUPS = [
  { title: "Product", links: [
    { href: "/#features", label: "How it works" },
    { href: "/#examples", label: "Examples" },
    { href: "/#pricing", label: "Pricing" },
  ] },
  { title: "Resources", links: [
    { href: "/docs", label: "Documentation" },
    { href: "/#usage", label: "Installation" },
    { href: "/#faq", label: "Questions & answers" },
    { href: "/#alternatives", label: "Compare tools" },
    { href: "/privacy", label: "Privacy" },
    { href: "/terms", label: "Terms" },
  ] },
] as const;

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-grid">
          <div className="footer-about">
            <Link href="/" className="footer-brand" aria-label={`${PRODUCT_NAME} home`}>
              <Image src="/logo-owl.webp" alt="" width={40} height={40} className="size-10 shrink-0 object-contain" />
              <span>{PRODUCT_NAME}</span>
            </Link>
            <p>A review agent on your side.<br />And on your servers.</p>
            <a className="footer-contact" href="mailto:hello@strivon.dev">Let’s talk <ArrowUpRight className="size-4" /></a>
          </div>
          {GROUPS.map(group => (
            <nav key={group.title} aria-label={`Footer ${group.title}`}>
              <h3>{group.title}</h3>
              <ul>{group.links.map(link => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
            </nav>
          ))}
          <div className="footer-note"><ArrowUpRight className="footer-note-mark" /><p>More thoughtful reviews.<br />Fewer things to worry about.</p><Link href="/#usage">Make it yours <ArrowUpRight className="size-4" /></Link></div>
        </div>
        <div className="footer-signature" aria-hidden="true">
          <DitherField variant="fold" className="footer-dither" />
          <div className="footer-wordmark">strivon<span>_</span></div>
          <span className="footer-signoff">A LITTLE MORE CONFIDENCE<br />IN EVERY COMMIT.</span>
        </div>
        <div className="footer-bottom"><span>© 2026 {PRODUCT_NAME}</span><span>Built for GitHub. Hosted by you.</span><a href="#main-content">Back to top <ArrowUpRight className="size-3.5" /></a></div>
      </div>
    </footer>
  );
}
