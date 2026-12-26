// TG-33. Read one aggregate cohort from stdin. Never read a database or a list of drivers.
import { readFileSync } from 'node:fs';

const fields = ['province', 'vehicle', 'approved', 'seen', 'from', 'until', 'online'];
const vehicles = ['all', 'unclassified', 'triciclo', 'moto', 'auto', 'confort', 'bicicleta'];
const hourMs = 3_600_000;
const havanaHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Havana', hour: '2-digit', hourCycle: 'h23',
});

// Match cubaTimeZone in packages/utils/src/date.ts and migration 00670.
// This standalone Node 20 CLI cannot import the TypeScript helper directly.
const extensionStart = Date.UTC(2026, 10, 1, 5);
const extensionEnd = Date.UTC(2027, 10, 7, 5);

function cubaHour(ms) {
  if (ms >= extensionStart && ms < extensionEnd) return new Date(ms - 4 * hourMs).getUTCHours();
  return Number(havanaHour.format(ms));
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function utcHour(text) {
  const time = typeof text === 'string' ? Date.parse(text) : NaN;
  const wholeHour = Number.isFinite(time) && time % hourMs === 0;
  check(wholeHour && new Date(time).toISOString().replace('.000Z', 'Z') === text,
    'Use UTC hour boundaries in YYYY-MM-DDTHH:00:00Z form.');
  return time;
}

const isCount = n => Number.isSafeInteger(n) && n >= 0;

function empty() {
  return { expected: 0, missing: 0, zero: 0, positive: 0, peak: null };
}

function record(group, count) {
  group.expected++;
  if (count === null) {
    group.missing++;
    return;
  }
  if (count === 0) group.zero++;
  else group.positive++;
  group.peak = Math.max(group.peak ?? 0, count);
}

function summarize(data) {
  check(data && fields.every(key => Object.hasOwn(data, key)) && Object.keys(data).length === fields.length,
    'Provide only the seven aggregate fields described in the TG-33 plan.');
  const { province, vehicle, approved, seen, from, until, online } = data;
  check(province === 'matanzas' && vehicles.includes(vehicle), 'Expected a Matanzas vehicle cohort.');
  check(isCount(approved) && isCount(seen) && seen <= approved, 'Invalid distinct profile totals.');
  const start = utcHour(from);
  const end = utcHour(until);
  check(end > start && Array.isArray(online) && online.length === (end - start) / hourMs,
    'Supply one value per UTC hour, using null for a missing snapshot.');

  const totals = empty();
  const byHour = new Map();
  let observations = 0;
  for (const [i, count] of online.entries()) {
    check(count === null || (isCount(count) && count <= seen), 'Invalid hourly count.');
    // Each UTC instant has exactly one local hour, even when Havana repeats midnight.
    const hour = cubaHour(start + i * hourMs);
    if (!byHour.has(hour)) byHour.set(hour, { hour, ...empty() });
    record(byHour.get(hour), count);
    record(totals, count);
    observations += count ?? 0;
  }
  check(seen <= observations, 'Distinct profiles exceed the observations in the window.');
  const havana = [...byHour.values()].sort((a, b) => a.hour - b.hour);
  return { province, vehicle, from, until, approved, seen, totals, havana };
}

let data;
try {
  data = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  // A JSON parser can echo the rejected payload. Only print safe diagnostics.
  console.error('Expected one JSON object on stdin.');
  process.exit(1);
}
try {
  console.log(JSON.stringify(summarize(data), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
