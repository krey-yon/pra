"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ButtonLink } from "@/components/button";
import { ArrowUpRight, Menu, X } from "@/components/vitrum-icons";
import { PRODUCT_NAME } from "@/lib/content";

interface NavDestination {
  readonly index: string;
  readonly href: string;
  readonly label: string;
}

const PRIMARY_LINKS: readonly NavDestination[] = [
  { index: "01", href: "/#features", label: "Pipeline" },
  { index: "02", href: "/#examples", label: "Commands" },
  { index: "03", href: "/#pricing", label: "Pricing" },
  { index: "04", href: "/docs", label: "Docs" },
];

export function Header() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [skipTransition, setSkipTransition] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const toggleButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const sentinel = topSentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      const first = entries[0];
      if (first) setIsScrolled(!first.isIntersecting);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setDrawerOpen(false);
      toggleButtonRef.current?.focus();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [drawerOpen]);

  function dismissMenuImmediately() {
    if (!drawerOpen) return;
    flushSync(() => {
      setSkipTransition(true);
      setDrawerOpen(false);
    });
  }

  function handleMenuToggle() {
    setSkipTransition(false);
    setDrawerOpen((prev) => !prev);
  }

  return (
    <>
      <div
        ref={topSentinelRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
      />
      <header
        data-stuck={isScrolled}
        data-open={drawerOpen}
        className="site-header sticky top-0 z-40"
      >
        <div className="navbar-shell">
          <Link
            href="/"
            aria-label={`${PRODUCT_NAME} home`}
            className="nav-brand flex min-w-0 items-center gap-2.5 text-text"
          >
            <Image
              src="/logo-owl.webp"
              alt=""
              width={32}
              height={32}
              priority
              className="size-8 shrink-0 object-contain"
            />
            <span className="truncate font-semibold">{PRODUCT_NAME}</span>
            <span className="hidden border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-text-tertiary sm:inline-block">
              SELF-HOSTED
            </span>
          </Link>

          <nav aria-label="Primary" className="nav-links hidden items-center md:flex">
            {PRIMARY_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="nav-link">
                <span className="font-mono text-[11px] text-accent-text">{link.index}</span>
                <span>{link.label}</span>
              </a>
            ))}
          </nav>

          <div className="nav-actions flex items-center gap-2">
            <ButtonLink
              href="/#usage"
              onClick={dismissMenuImmediately}
              className="nav-deploy h-9"
              trailingIcon={<ArrowUpRight className="size-4" />}
            >
              Deploy agent
            </ButtonLink>
            <button
              ref={toggleButtonRef}
              type="button"
              onClick={handleMenuToggle}
              aria-expanded={drawerOpen}
              aria-controls="mobile-menu"
              aria-label={drawerOpen ? "Close menu" : "Open menu"}
              className="btn btn-ghost size-9 px-0 md:hidden"
            >
              <span className="swap size-5" aria-hidden="true">
                <span data-shown={!drawerOpen} className="grid place-items-center">
                  <Menu className="size-5" />
                </span>
                <span data-shown={drawerOpen} className="grid place-items-center">
                  <X className="size-5" />
                </span>
              </span>
            </button>
          </div>
        </div>

        <div
          id="mobile-menu"
          data-open={drawerOpen}
          data-instant={skipTransition}
          className="menu-panel mobile-navigation bg-surface md:hidden"
        >
          <nav aria-label="Mobile" className="flex flex-col divide-y divide-line">
            {PRIMARY_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={dismissMenuImmediately}
                className="flex items-center gap-3 px-4 py-3 text-ui text-text-secondary hover:bg-bg hover:text-text"
              >
                <span className="font-mono text-xs text-accent-text">{link.index}</span>
                <span>{link.label}</span>
              </a>
            ))}
          </nav>
        </div>
      </header>
    </>
  );
}
