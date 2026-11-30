"use client";

import MessageQueue from "anatomy-figures/message-queue";
import { DitherField } from "@/components/dither-field";
import { useEffect, useRef } from "react";

const THEME = {
  base: "light",
  "--anatomy-card": "transparent",
  "--anatomy-face": "#fffdf8",
  "--anatomy-top": "#fffdf8",
  "--anatomy-lit": "#c14b25",
  "--anatomy-lit-top": "#fff1e5",
  "--anatomy-lit-shade": "#eac6aa",
  "--anatomy-hi": "#a83d1d",
  "--anatomy-mid": "#897563",
  "--anatomy-lo": "#b6a38c",
  "--anatomy-faint": "#dfd2bf",
  "--anatomy-text": "#28251f",
  "--anatomy-muted": "#75695b",
} as const;

const PLATE_CSS = `
  .iso .iso-plate, .iso-plate {
    background: transparent; box-shadow: none; border: none;
    padding: 0; --anatomy-paper: #fffdf8;
  }
  .iso-plate-corners { display: none; }
  .iso-plate:has(.iso-stage:focus-visible) {
    outline: 2px solid #c14b25; outline-offset: 4px; border-radius: 16px;
  }
  :host, .iso, .iso-plate, .iso-stage, .mq-svg, svg, svg * {
    cursor: default !important;
  }
`;

export function HeroAnatomy() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let sheet: CSSStyleSheet | undefined;
    let shadow: ShadowRoot | null | undefined;
    let frame = 0;
    const attach = () => {
      shadow = root.current?.querySelector("*")?.shadowRoot;
      if (!shadow) {
        frame = requestAnimationFrame(attach);
        return;
      }
      sheet = new CSSStyleSheet();
      sheet.replaceSync(PLATE_CSS);
      shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
    };
    attach();
    return () => {
      cancelAnimationFrame(frame);
      if (shadow && sheet) shadow.adoptedStyleSheets = shadow.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }, []);

  return (
    <figure className="review-workspace" aria-labelledby="workspace-caption">
      <div className="workspace-scene">
        <DitherField className="hero-dither" />
        <div className="engine-label"><span className="workspace-status" /> THE REVIEW ENGINE</div>
        <div ref={root} className="hero-figure workspace-machine"><MessageQueue theme={THEME} /></div>
      </div>
      <figcaption id="workspace-caption" className="engine-caption">
        <span><b>01</b> Open a PR</span><span className="engine-connector" aria-hidden="true" />
        <span><b>02</b> Agent reviews</span><span className="engine-connector" aria-hidden="true" />
        <span><b>03</b> Ship better code</span>
      </figcaption>
    </figure>
  );
}
