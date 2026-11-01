import { AppError } from "../../errors/app-error.ts";

export async function paginateList<T>(
  readPage: (page: number) => Promise<readonly T[]>,
  perPage: number,
): Promise<T[]> {
  if (!Number.isInteger(perPage) || perPage < 1) {
    throw new AppError("invalid_page_size", "invalid page size");
  }

  const items: T[] = [];
  let page = 1;
  while (page <= 20) {
    const pageItems = await readPage(page);
    items.push(...pageItems);
    if (pageItems.length < perPage) {
      return items;
    }
    page += 1;
  }
  throw new AppError("page_limit", "page limit");
}
