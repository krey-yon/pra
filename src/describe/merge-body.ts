const start = "<!-- strivon:description:start -->";
const end = "<!-- strivon:description:end -->";

export function mergeManagedBlock(existingBody: string, managedBody: string): string {
  const block = `${start}\n${managedBody}\n${end}`;
  const startAt = existingBody.indexOf(start);
  const endAt = existingBody.indexOf(end);
  if (startAt === -1 || endAt === -1 || endAt < startAt) {
    if (existingBody.trim().length === 0) {
      return block;
    }
    return `${existingBody.trimEnd()}\n\n${block}`;
  }
  const before = existingBody.slice(0, startAt);
  const after = existingBody.slice(endAt + end.length);
  return `${before}${block}${after}`;
}

export function refuseUnsupportedVisual(claim: string, diffPaths: readonly string[]): boolean {
  if (!/screenshot|recording|video/i.test(claim)) {
    return false;
  }
  return !diffPaths.some((path) => /\.(png|jpe?g|gif|webp|mp4|webm)$/i.test(path));
}

export function sanitizeDiagram(diagram: string): string {
  return diagram.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "");
}
