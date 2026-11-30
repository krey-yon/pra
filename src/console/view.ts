/** The same application shell serves first-run setup and authenticated operation. */
export function consolePage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Strivon · Your instance</title><link rel="icon" href="/assets/logo-owl.webp"><link rel="preload" href="/assets/geist-sans.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/assets/console.css"><script src="/assets/console.js" defer></script></head><body><div id="app"><main class="boot"><a class="wordmark" href="/"><img src="/assets/logo-owl.webp" width="36" height="36" alt="">Strivon</a><p role="status">Opening your instance…</p><noscript>JavaScript is required for account setup and the operator console.</noscript></main></div></body></html>`;
}
