// ============================================================
// The phone's time zone in a test (TG-102 review, TG102-02).
//
// Node moves Date to a new process.env.TZ only on a process's main thread. In a
// worker thread (vitest's `threads` pool) Date keeps the zone it started with,
// so a test that "puts the phone in Los Angeles" could run in Tokyo and pass
// without exercising the case. setDeviceTimeZone sets TZ and checks that Date
// really reads that zone, or throws. The screens project runs in forks for this.
//
// JavaScript, not TypeScript, so a plain worker thread can import it (its test).
// ============================================================

const PROBE_MS = Date.UTC(2026, 11, 10, 3, 30);

/** The hour `zone` shows at `ms`, from Intl (which never reads TZ for an explicit zone). */
function hourIn(zone, ms) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(ms));
}

/** Put the device in `zone` (an IANA name) and check Date follows it. */
export function setDeviceTimeZone(zone) {
  process.env.TZ = zone;
  const want = hourIn(zone, PROBE_MS);
  const got = new Date(PROBE_MS).getHours();
  if (got !== want) {
    throw new Error(
      `The device time zone did not change to ${zone}: Date reads ${got} h at 2026-12-10T03:30Z, `
        + `${zone} is ${want} h. TZ does not reach Date in a worker thread; run this file with pool: 'forks'.`,
    );
  }
}
