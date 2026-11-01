export function hiddenFindingId(id: string): string { return `<!-- pra-finding:${id} -->`; }
export function readHiddenFindingId(body: string): string | null {
  const match = body.match(/<!-- pra-finding:([A-Za-z0-9_-]+) -->/);
  return match?.[1] ?? null;
}
