// The team's alert addresses, as platform_config keeps them (business_notification_email): one
// address or several separated by commas, sometimes stored as a JSON-quoted string. Resend takes
// several recipients only as an array of strings ("For multiple addresses, send as an array of
// strings", docs of POST /emails), so a sender splits the list before it calls Resend.
//
// Returns each address once, trimmed, in the order given; entries that are not an address are
// dropped. An array value is read the same way.

// Parts separated by single dots on both sides of the @, and at least two in the domain.
const ADDRESS = /^[^\s@,<>".]+(?:\.[^\s@,<>".]+)*@[^\s@,<>".]+(?:\.[^\s@,<>".]+)+$/;

export function recipientList(value: unknown): string[] {
  let raw: unknown = value;
  if (typeof raw === 'string' && raw.trim().startsWith('"')) {
    try {
      raw = JSON.parse(raw.trim());
    } catch {
      // Not JSON after all: read it as it is.
    }
  }
  const parts = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string').flatMap((item) => item.split(','))
    : typeof raw === 'string'
      ? raw.split(',')
      : [];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const address = part.trim();
    if (!ADDRESS.test(address)) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(address);
  }
  return out;
}
