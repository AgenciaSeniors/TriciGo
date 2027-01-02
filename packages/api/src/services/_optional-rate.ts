/** Bound an optional read only. A late answer cannot continue a timed-out save or quote. */
export async function optionalRateWithin(
  read: () => Promise<number | null>,
  timeoutMs: number,
): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rate = await Promise.race([
      Promise.resolve().then(read),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
    return typeof rate === 'number' && Number.isFinite(rate) && rate >= 100 && rate <= 5000
      ? rate : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
