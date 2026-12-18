// Fixture for dateFormat.test.ts (TG-155 review, B3): every call below formats a date outside
// lib/formatDate.ts, and the date guard must report each one. Never imported by the panel.
const d = new Date('2026-01-15T03:00:00Z');
export const byVariable = d.toLocaleString();
export const fromNow = new Date(Date.now()).toLocaleString();
export const multiLine = d.toLocaleString('es', {
  timeZone: 'America/Havana',
  hour: '2-digit',
});
export const maybe: Date | null = Math.random() > 2 ? d : null;
export const optional = maybe?.toLocaleString();
export const dayOnly = d.toLocaleDateString();
export const intl = new Intl.DateTimeFormat('es').format(d);
export const byIndex = d['toLocaleString']();
export const viaGlobal = new globalThis.Intl.DateTimeFormat('es').format(d);
const { DateTimeFormat } = Intl;
export const destructured = new DateTimeFormat('es').format(d);
const Fmt = Intl.DateTimeFormat;
export const aliased = new Fmt('es').format(d);
export const parenthesized = (d.toLocaleDateString)();
export const calledWithoutNew = Fmt('es').format(d);
