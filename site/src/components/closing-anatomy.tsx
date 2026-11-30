"use client";

import GitMerge from "anatomy-figures/git-merge";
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
  .iso-plate-corners, .iso-plate-corner { display: none; }
  .iso-plate:has(.iso-stage:focus-visible) {
    outline: 2px solid #c14b25; outline-offset: 4px; border-radius: 16px;
  }
  :host, .iso, .iso-plate, .iso-stage, .gm-svg, svg, svg * {
    cursor: default !important;
  }
`;

export function ClosingAnatomy() {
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
    <figure className="closing-art" aria-labelledby="closing-art-caption">
      <DitherField variant="hero" className="closing-dither" />
      <div className="closing-art-label"><span className="workspace-status" /> BUILT TO SHIP</div>
      <div ref={root} className="closing-machine"><GitMerge theme={THEME} /></div>
      <figcaption id="closing-art-caption" className="closing-art-caption">
        YOUR BRANCH. A SECOND SET OF EYES. A BETTER MERGE.
      </figcaption>
    </figure>
  );
}
