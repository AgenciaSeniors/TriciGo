// What an app keeps on the device for later (chat messages, trip points) belongs to an account.
// When that account is deleted it goes with it, whatever screen asked for the deletion.

/** A phone that never answers must not keep the person inside an account that no longer exists. */
const LIMIT_MS = 3_000;

const cleanups = new Set<(userId: string) => Promise<unknown>>();

/** Take an account's own data off this device when it is deleted. Called once, by whoever keeps it. */
export function onAccountDeleted(cleanup: (userId: string) => Promise<unknown>): void {
  cleanups.add(cleanup);
}

/** The server deleted this account. Never rejects; what takes too long goes on by itself. */
export async function forgetOnDevice(userId: string): Promise<void> {
  await Promise.race([
    Promise.allSettled([...cleanups].map(async (cleanup) => cleanup(userId))),
    new Promise((resolve) => setTimeout(resolve, LIMIT_MS)),
  ]);
}
