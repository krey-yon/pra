import { FileFinder } from "@ff-labs/fff-node";
import { AppError } from "../errors/app-error.ts";

export async function searchWorkspaceFiles(root: string, query: string): Promise<string[]> {
  if (query.trim().length === 0) {
    throw new AppError("invalid_search", "invalid search");
  }
  const created = FileFinder.create({ basePath: root });
  if (!created.ok) {
    throw new AppError("search_failed", "search failed");
  }
  const finder = created.value;
  try {
    await finder.waitForScan(5_000);
    const found = finder.fileSearch(query);
    if (!found.ok) {
      throw new AppError("search_failed", "search failed");
    }
    return found.value.items.map((item) => item.relativePath);
  } finally {
    finder.destroy();
  }
}
