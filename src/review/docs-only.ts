export function isDocsOnly(paths: readonly string[]): boolean {
  return paths.length > 0 && paths.every((path) => /\.(md|mdx|txt|rst)$/i.test(path));
}

export function docsOnlyPath(paths: readonly string[]): "short" | "full" {
  return isDocsOnly(paths) ? "short" : "full";
}
