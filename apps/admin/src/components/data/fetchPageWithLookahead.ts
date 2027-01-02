/** Use a page-based service without shifting the offset of the requested page. */
export async function fetchPageWithLookahead<T>(
  fetchPage: (page: number, pageSize: number) => Promise<T[]>,
  page: number,
  pageSize: number,
) {
  const rows = await fetchPage(page, pageSize);
  // With a one-row page, the page number is the offset of the first unseen row.
  const hasMore = rows.length === pageSize && (await fetchPage((page + 1) * pageSize, 1)).length > 0;
  return { rows, hasMore };
}
