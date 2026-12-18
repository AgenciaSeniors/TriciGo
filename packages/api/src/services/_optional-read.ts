/** Auxiliary record reads fail independently, including rejected transport promises. */
export async function optionalRead<T>(query: PromiseLike<{ data: T | null; error: unknown; count?: number | null }>) {
  try {
    return await query;
  } catch (error: unknown) {
    return { data: null, error, count: null };
  }
}
