// Compares two `pnpm audit --prod --json` reports. An advisory is new when the head report has it
// for a module version the base report does not. Only high and critical count: master carried 78
// of them on 2026-11-20, so the check stops new ones without blocking on the old ones.

const SERIOUS = new Set(['high', 'critical']);
const MAX_ACCEPT_DAYS = 366;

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

// accepted: [{ id, module, reason, until: 'YYYY-MM-DD' }], already validated. An acceptance covers
// that advisory in that module only. today: 'YYYY-MM-DD'.
export function newAdvisories(baseReport, headReport, accepted, today) {
  const base = findings(baseReport);
  const byKey = new Map(accepted.map((entry) => [`${entry.id}|${entry.module}`, entry]));
  const errors = [];
  const notices = [];
  for (const [key, f] of findings(headReport)) {
    if (base.has(key)) continue;
    const entry = byKey.get(`${f.id}|${f.module}`);
    if (entry && entry.until >= today) {
      notices.push(`${f.id} ${f.module}@${f.version} accepted until ${entry.until}: ${entry.reason}`);
      continue;
    }
    errors.push(`${f.severity} ${f.id} in ${f.module}@${f.version}: ${f.title}${entry ? ` (accepted until ${entry.until}, expired)` : ''}`);
  }
  return { errors, notices };
}

const isRealDate = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
};

// Problems of security/audit-accepted.json. today bounds `until`: an acceptance lasts at most a year,
// so none is permanent.
export function validateAccepted(list, today) {
  if (!Array.isArray(list)) return ['security/audit-accepted.json must be a JSON array.'];
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + MAX_ACCEPT_DAYS);
  const problems = [];
  for (const [i, entry] of list.entries()) {
    if (!/^GHSA-[\w-]+$/.test(entry?.id ?? '')) problems.push(`entry ${i}: "id" must be a GHSA id.`);
    if (typeof entry?.module !== 'string' || entry.module.trim() === '') problems.push(`entry ${i}: "module" must name the package.`);
    if (typeof entry?.reason !== 'string' || entry.reason.trim().length < 10) problems.push(`entry ${i}: "reason" needs 10+ characters.`);
    if (!isRealDate(entry?.until ?? '')) problems.push(`entry ${i}: "until" must be a real date, YYYY-MM-DD.`);
    else if (new Date(`${entry.until}T00:00:00Z`) > limit) problems.push(`entry ${i}: "until" can be at most a year away.`);
  }
  return problems;
}

// Whether a pnpm-workspace.yaml mentions auditConfig in any spelling YAML allows (quoted, inline,
// kebab-case). pnpm 9 ignores it there; pnpm 10 reads settings from that file, and a PR can bump
// pnpm through packageManager.
export const mentionsAuditConfig = (yaml) => /audit[-_]?config/i.test(String(yaml ?? ''));

// A PR that changes `auditConfig` (ignoreGhsas, ignoreCves) would hide advisories from its own
// audit. Advisories are accepted in security/audit-accepted.json instead, which CI reads from
// master. In pnpm-workspace.yaml, rather than parsing YAML, any change to the file is refused when
// either version mentions auditConfig. The .npmrc settings that could change the report (registry,
// audit level, pnpmfile) are overridden on the command line and in the environment, so a .npmrc
// change is not refused.
export function auditConfigProblems({ basePackage, headPackage, baseWorkspace, headWorkspace }) {
  const problems = [];
  const config = (pkg) => JSON.stringify(pkg?.pnpm?.auditConfig ?? null);
  const instead = 'Accept the advisory in security/audit-accepted.json instead, in its own PR.';
  if (config(basePackage) !== config(headPackage)) {
    problems.push(`This PR changes pnpm.auditConfig in package.json, which hides advisories from the audit. ${instead}`);
  }
  const workspaceChanged = String(baseWorkspace ?? '') !== String(headWorkspace ?? '');
  if (workspaceChanged && (mentionsAuditConfig(baseWorkspace) || mentionsAuditConfig(headWorkspace))) {
    problems.push(`This PR changes pnpm-workspace.yaml, which mentions auditConfig: that setting hides advisories from the audit. ${instead}`);
  }
  return problems;
}
