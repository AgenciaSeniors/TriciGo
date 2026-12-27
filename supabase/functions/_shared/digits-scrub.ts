/**
 * An error text from Digits, without the phone number or the code: they are replaced where they
 * appear (with or without + and 53), and then any run of 6 or more digits, spaces, dots, dashes
 * or brackets that starts and ends with a digit ("482915", "+53-6355-5012", "(+53) 63555012").
 */
export function scrubDigitsText(text: unknown, secrets: readonly string[]): string | null {
  if (typeof text !== 'string') return null;
  let out = text;
  const literals = secrets
    .flatMap((s) => [s, s.replace(/^\+/, ''), s.replace(/^\+53/, '')])
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const literal of literals) out = out.split(literal).join('[number]');
  return out.replace(/\+?\d[\d\s().-]{4,}\d/g, '[number]');
}
