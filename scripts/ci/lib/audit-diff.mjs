// Compares two `pnpm audit --prod --json` reports. An advisory is new when the head report has it
// for a module version the base report does not. Only high and critical count: master carried 78
// of them on 2026-11-20, so the check stops new ones without blocking on the old ones.

const SERIOUS = new Set(['high', 'critical']);

// Map("<GHSA>|<module>@<version>" -> { id, module, version, severity, title })
export function findings(report) {
  const out = new Map();
  for (const advisory of Object.values(report?.advisories ?? {})) {
    if (!SERIOUS.has(advisory.severity)) continue;
    const versions = (advisory.findings ?? []).map((f) => f.version);
    for (const version of versions.length ? versions : ['?']) {
      out.set(`${advisory.github_advisory_id}|${advisory.module_name}@${version}`, {
        id: advisory.github_advisory_id,
        module: advisory.module_name,
        version,
        severity: advisory.severity,
        title: advisory.title,
      });
    }
  }
  return out;
}

// accepted: [{ id, reason, until: 'YYYY-MM-DD' }]. today: 'YYYY-MM-DD'.
export function newAdvisories(baseReport, headReport, accepted, today) {
  const base = findings(baseReport);
  const byId = new Map(accepted.map((entry) => [entry.id, entry]));
  const errors = [];
  const notices = [];
  for (const [key, f] of findings(headReport)) {
    if (base.has(key)) continue;
    const entry = byId.get(f.id);
    if (entry && entry.until >= today) {
      notices.push(`${f.id} ${f.module}@${f.version} accepted until ${entry.until}: ${entry.reason}`);
      continue;
    }
    errors.push(`${f.severity} ${f.id} in ${f.module}@${f.version}: ${f.title}${entry ? ` (accepted until ${entry.until}, expired)` : ''}`);
  }
  return { errors, notices };
}

export function validateAccepted(list) {
  if (!Array.isArray(list)) return ['security/audit-accepted.json must be a JSON array.'];
  const problems = [];
  for (const [i, entry] of list.entries()) {
    if (!/^GHSA-[\w-]+$/.test(entry?.id ?? '')) problems.push(`entry ${i}: "id" must be a GHSA id.`);
    if (typeof entry?.reason !== 'string' || entry.reason.trim().length < 10) problems.push(`entry ${i}: "reason" needs 10+ characters.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry?.until ?? '')) problems.push(`entry ${i}: "until" must be YYYY-MM-DD.`);
  }
  return problems;
}
