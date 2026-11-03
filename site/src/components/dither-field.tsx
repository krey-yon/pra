"use client";

import { useEffect, useRef } from "react";

const BAYER_8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
].map((row) => row.map((value) => (value + 0.5) / 64));

const CELL = 4;
const INK: readonly [number, number, number] = [188, 71, 36];
const REVEAL_MS = 600;
const STACKED_BELOW_PX = 1024;

type Variant = "hero" | "band" | "fold";

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function weather(nx: number, ny: number, t: number): number {
  return (
    Math.sin(nx * 5.1 + t) * Math.sin(ny * 3.7 - t * 0.6) * 0.5 +
    Math.sin((nx + ny) * 9.3 - t * 1.1) * 0.25 +
    Math.sin(nx * 17.0 - ny * 11.0 + t * 0.8) * 0.12
  );
}

function shape(variant: Variant, nx: number, ny: number, stacked: boolean): number {
  switch (variant) {
    case "hero": {
      const cloud = 1 - smoothstep(0.15, 0.64, Math.hypot((nx - 0.53) * 0.9, (ny - 0.45) * 1.1));
      const edge = smoothstep(0.08, 0.22, ny) * (1 - smoothstep(0.75, 1, ny));
      return cloud * edge * (stacked ? 0.85 : 1);
    }
    case "band": {
      const middle = 1 - smoothstep(0.0, 0.45, Math.abs(ny - 0.32));
      return middle * (0.3 + smoothstep(0.1, 0.5, Math.abs(nx - 0.5)) * 0.7);
    }
    case "fold":
      return smoothstep(0.25, 1, ny) * (0.35 + smoothstep(0.12, 0.48, Math.abs(nx - 0.5)) * 0.65);
  }
}

function reveal(nx: number, elapsed: number): number {
  return smoothstep(0, 1, elapsed / REVEAL_MS * 1.6 - (1 - nx) * 0.6);
}

export function DitherField({
  className,
  variant = "hero",
}: {
  readonly className?: string;
  readonly variant?: Variant;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return undefined;
    }

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let visible = true;
    let raf = 0;
    let last = 0;

    const draw = (time: number) => {
      const columns = Math.max(1, Math.ceil(canvas.clientWidth / CELL));
      const rows = Math.max(1, Math.ceil(canvas.clientHeight / CELL));
      if (canvas.width !== columns || canvas.height !== rows) {
        canvas.width = columns;
        canvas.height = rows;
      }
      const image = context.createImageData(columns, rows);
      const stacked = canvas.clientWidth < STACKED_BELOW_PX;
      const t = still ? 0 : time * 0.0008;
      const elapsed = still ? REVEAL_MS : time - start;
      for (let y = 0; y < rows; y += 1) {
        const ny = y / rows;
        const bayerRow = BAYER_8[y % 8];
        for (let x = 0; x < columns; x += 1) {
          const nx = x / columns;
          const base = shape(variant, nx, ny, stacked);
          if (base <= 0) {
            continue;
          }
          const value = (base * 0.46 + weather(nx, ny, t) * 0.65 * base) * reveal(nx, elapsed);
          if (value <= bayerRow[x % 8]) {
            continue;
          }
          const i = (y * columns + x) * 4;
          image.data[i] = INK[0];
          image.data[i + 1] = INK[1];
          image.data[i + 2] = INK[2];
          image.data[i + 3] = 255;
        }
      }
      context.putImageData(image, 0, 0);
    };

    const loop = (time: number) => {
      raf = window.requestAnimationFrame(loop);
      if (visible && time - last > 66) {
        last = time;
        draw(time);
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
    });
    observer.observe(canvas);

    draw(performance.now());
    if (!still) {
      raf = window.requestAnimationFrame(loop);
    }
    const onResize = () => draw(performance.now());
    window.addEventListener("resize", onResize);

    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [variant]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={className}
      style={{ imageRendering: "pixelated" }}
    />
  );
}
