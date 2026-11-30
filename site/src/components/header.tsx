"use client";

import { ArrowUpRight, Menu, X } from "@/components/vitrum-icons";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ButtonLink } from "@/components/button";
import { PRODUCT_NAME } from "@/lib/content";

const NAV = [
  { n: "01", href: "/#features", label: "Pipeline" },
  { n: "02", href: "/#examples", label: "Commands" },
  { n: "03", href: "/#pricing", label: "Pricing" },
  { n: "04", href: "/docs", label: "Docs" },
] as const;

export function Header() {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [stuck, setStuck] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const node = sentinel.current;
    if (node === null) {
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry !== undefined) {
        setStuck(!entry.isIntersecting);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const closeForNavigation = () => {
    if (!open) {
      return;
    }
    flushSync(() => {
      setInstant(true);
      setOpen(false);
    });
  };

  return (
    <>
      <div
        ref={sentinel}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
      />
      <header
        data-stuck={stuck}
        data-open={open}
        className="site-header sticky top-0 z-40"
      >
        <div className="navbar-shell">
          <Link
            href="/"
            className="nav-brand flex min-w-0 items-center gap-2.5 text-text"
            aria-label={`${PRODUCT_NAME} home`}
          >
            <Image
              src="/logo-owl.webp"
              alt=""
              width={32}
              height={32}
              className="size-8 shrink-0 object-contain"
              priority
            />
            <span className="truncate font-semibold">{PRODUCT_NAME}</span>
            <span className="hidden border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider text-text-tertiary uppercase sm:inline-block">
              SELF-HOSTED
            </span>
          </Link>

          <nav aria-label="Primary" className="nav-links hidden items-center md:flex">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} className="nav-link">
                <span className="font-mono text-[11px] text-accent-text">{item.n}</span>
                <span>{item.label}</span>
              </a>
            ))}
          </nav>

          <div className="nav-actions flex items-center gap-2">
            <ButtonLink
              href="/#usage"
              className="nav-deploy h-9"
              trailingIcon={<ArrowUpRight className="size-4" />}
              onClick={closeForNavigation}
            >
              Deploy agent
            </ButtonLink>
            <button
              ref={menuButton}
              type="button"
              className="btn btn-ghost size-9 px-0 md:hidden"
              aria-expanded={open}
              aria-controls="mobile-menu"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => {
                setInstant(false);
                setOpen((value) => !value);
              }}
            >
              <span className="swap size-5" aria-hidden="true">
                <span data-shown={!open} className="grid place-items-center">
                  <Menu className="size-5" />
                </span>
                <span data-shown={open} className="grid place-items-center">
                  <X className="size-5" />
                </span>
              </span>
            </button>
          </div>
        </div>

        <div
          id="mobile-menu"
          data-open={open}
          data-instant={instant}
          className="menu-panel mobile-navigation bg-surface md:hidden"
        >
          <nav aria-label="Mobile" className="flex flex-col divide-y divide-line">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="flex items-center gap-3 px-4 py-3 text-ui text-text-secondary hover:bg-bg hover:text-text"
                onClick={closeForNavigation}
              >
                <span className="font-mono text-xs text-accent-text">{item.n}</span>
                <span>{item.label}</span>
              </a>
            ))}
          </nav>
        </div>
      </header>
    </>
  );
}
