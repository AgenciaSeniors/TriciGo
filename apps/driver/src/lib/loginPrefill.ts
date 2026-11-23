// The number the login screen should show already typed (00699). The signup conflict
// screen signs out and opens the login with the number of the account the person
// already has; signing out also makes the root layout replace the route with a plain
// /(auth)/login, which can win the race and drop the route parameter. This survives it.
let pending: string | null = null;

export function setLoginPrefill(phone: string | null): void {
  pending = phone;
}

/** The prefilled number, once: reading it clears it. */
export function consumeLoginPrefill(): string | null {
  const value = pending;
  pending = null;
  return value;
}
