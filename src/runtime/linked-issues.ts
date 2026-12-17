/** Extracts same-repo issue references from PR title/body (Fixes/Closes/Resolves + #N). */
export function extractIssueReferences(text: string, max = 2): number[] {
  const numbers: number[] = [];
  const add = (value: string | undefined) => {
    if (!value) return;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return;
    if (!numbers.includes(parsed)) numbers.push(parsed);
  };
  const keywordPattern = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)\s*:?\s*#(\d{1,10})\b/gi;
  for (const match of text.matchAll(keywordPattern)) {
    add(match[1]);
    if (numbers.length >= max) return numbers.slice(0, max);
  }
  const standalonePattern = /(^|[^\w/])#(\d{1,10})\b/g;
  for (const match of text.matchAll(standalonePattern)) {
    add(match[2]);
    if (numbers.length >= max) return numbers.slice(0, max);
  }
  return numbers.slice(0, max);
}

/** Returns issues in order, bounded to 1 KB each and 2 KB total. */
export function boundLinkedIssues<T extends { number: number; title: string; body: string }>(
  issues: readonly T[],
  maxIssues = 2,
  maxBytesPerIssue = 1_000,
  maxTotalBytes = 2_048,
): T[] {
  const out: T[] = [];
  let usedBytes = 0;
  for (const issue of issues.slice(0, maxIssues)) {
    if (usedBytes >= maxTotalBytes) break;
    const budget = Math.min(maxBytesPerIssue, maxTotalBytes - usedBytes);
    const title = issue.title.replace(/\s+/g, " ").trim().slice(0, 200);
    let body = issue.body.trim();
    while (
      Buffer.byteLength(body, "utf8") > Math.max(0, budget - Buffer.byteLength(title, "utf8"))
    ) {
      body = body.slice(0, Math.max(0, Math.floor(body.length * 0.85)));
    }
    const bounded = { ...issue, title, body };
    usedBytes += Buffer.byteLength(title, "utf8") + Buffer.byteLength(body, "utf8");
    out.push(bounded);
  }
  return out;
}
