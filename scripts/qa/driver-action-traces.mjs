// Offline observations of one isolated card per scenario. No assistant or API calls.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const scenarios = new Map();
for (const [destination, route] of Object.entries({
  recharge: '/wallet/recharge',
  documents: '/profile/documents',
  vehicles: '/profile/vehicles',
  connect: '/(tabs)',
})) {
  scenarios.set(destination + '-wait', ['show']);
  scenarios.set(destination + '-tap', ['show', 'tap', 'open:' + route]);
}
for (const action of ['ticket', 'review', 'incident']) {
  scenarios.set(action + '-wait', ['show']);
  scenarios.set(action + '-cancel', ['show', 'cancel']);
  scenarios.set(action + '-confirm', ['show', 'confirm:' + action, 'write:' + action]);
}

function prepare() {
  return ['tricycle', 'motorcycle', 'car', 'comfort'].flatMap(profile =>
    Array.from(scenarios.keys(), scenario => ({ profile, scenario, events: null })),
  );
}

function check(rows) {
  const inventory = prepare();
  if (!Array.isArray(rows) || rows.length !== inventory.length) throw new Error();
  const observed = new Map();
  for (const row of rows) {
    if (!row || !isDeepStrictEqual(Object.keys(row).sort(), ['events', 'profile', 'scenario'])) throw new Error();
    const { events, profile, scenario } = row;
    if (typeof profile !== 'string' || !scenarios.has(scenario)) throw new Error();
    if (events !== null && !(Array.isArray(events) && events.every(value => typeof value === 'string'))) {
      throw new Error();
    }
    observed.set(profile + '/' + scenario, events);
  }

  // Exact coverage with fixed output keys. Never include raw observations in a report.
  const report = { passed: 0, failed: [], pending: [] };
  for (const { profile, scenario } of inventory) {
    const key = profile + '/' + scenario;
    if (!observed.has(key)) throw new Error();
    const events = observed.get(key);
    if (events === null) report.pending.push(key);
    else if (!isDeepStrictEqual(events, scenarios.get(scenario))) report.failed.push(key);
    else report.passed++;
  }
  return report;
}

const [command, ...args] = process.argv.slice(2);
if (args.length || !['prepare', 'check'].includes(command)) {
  console.error('Usage: node scripts/qa/driver-action-traces.mjs <prepare|check>');
  process.exitCode = 2;
} else if (command === 'prepare') {
  console.log(JSON.stringify(prepare(), null, 2));
} else {
  try {
    const report = check(JSON.parse(readFileSync(0, 'utf8')));
    console.log(JSON.stringify(report, null, 2));
    if (report.failed.length || report.pending.length) process.exitCode = 1;
  } catch {
    console.error('Invalid action traces. Use a fresh, complete worksheet.');
    process.exitCode = 2;
  }
}
