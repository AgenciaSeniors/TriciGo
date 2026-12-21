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

// JSON.parse keeps only the last value of a repeated key. In valid JSON
// each colon outside a string marks one field, including escaped key names.
// The worksheet is flat: each row must have exactly the three fields below.
function countFields(input) {
  let quoted = false;
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '\\') i++; // Skip the escaped character, including a quote or backslash.
    else if (input[i] === '"') quoted = !quoted;
    else if (!quoted && input[i] === ':') count++;
  }
  return count;
}

function check(input) {
  const rows = JSON.parse(input);
  const fields = ['events', 'profile', 'scenario'];
  const inventory = prepare();
  if (!Array.isArray(rows) || rows.length !== inventory.length) throw new Error();
  if (countFields(input) !== rows.length * fields.length) throw new Error();
  const observed = new Map();
  for (const row of rows) {
    if (!row || !isDeepStrictEqual(Object.keys(row).sort(), fields)) throw new Error();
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
    const report = check(readFileSync(0, 'utf8'));
    console.log(JSON.stringify(report, null, 2));
    if (report.failed.length || report.pending.length) process.exitCode = 1;
  } catch {
    console.error('Invalid action traces. Use a fresh, complete worksheet.');
    process.exitCode = 2;
  }
}
