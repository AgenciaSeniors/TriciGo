/**
 * The server's rule for a reason: 3 characters or more, 5 to change a role. Counted as Postgres does,
 * an emoji as one: `length` counts it as two, and the button came on for a reason the server refuses.
 */
export function isReasonValid(reason: string, min = 3): boolean {
  return [...reason.trim()].length >= min;
}
