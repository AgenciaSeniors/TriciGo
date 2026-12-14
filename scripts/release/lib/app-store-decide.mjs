// Pure decisions of the App Store flow. Rules from two incidents:
// - 2026-09-09: a review submission created on top of a rejected version stayed empty and
//   could not be deleted by API. Rejected versions are resubmitted from the console.
// - The review submission list once came back empty while two existed, so an open
//   submission is checked by state AND the version itself must be PREPARE_FOR_SUBMISSION.
export const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED']);
export const REJECTED = new Set(['REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
export const LOCKED = new Set([
  'READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'ACCEPTED', 'PENDING_APPLE_RELEASE',
  'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION', 'WAITING_FOR_EXPORT_COMPLIANCE',
]);
export const DONE = new Set([
  'READY_FOR_DISTRIBUTION', 'READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION',
  'REMOVED_FROM_SALE', 'DEVELOPER_REMOVED_FROM_SALE',
]);
export const OPEN_SUBMISSION_STATES = [
  'READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'UNRESOLVED_ISSUES', 'CANCELING', 'COMPLETING',
];
export const OPTIONAL_AGE_FIELDS = new Set(['kidsAgeBand', 'gracRatingClassificationNumber', 'developerAgeRatingInfoUrl']);

export const versionState = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState;

export function decideVersion(versions, target) {
  const same = versions.filter((v) => v.attributes.versionString === target);
  const others = versions.filter((v) => v.attributes.versionString !== target && !DONE.has(versionState(v)));
  if (same.length > 1) return { action: 'stop', reason: `App Store Connect has ${same.length} versions called ${target}` };
  if (others.length) {
    const o = others[0];
    return {
      action: 'stop',
      reason: `version ${o.attributes.versionString} is ${versionState(o)}; finish or remove it in App Store Connect first`,
    };
  }
  if (same.length === 0) return { action: 'create' };
  const version = same[0];
  const state = versionState(version);
  if (EDITABLE.has(state)) return { action: 'update', version };
  if (REJECTED.has(state)) {
    return { action: 'stop', reason: `version ${target} is ${state}; resubmit it from App Store Connect, which reuses the rejected submission` };
  }
  if (LOCKED.has(state)) return { action: 'stop', reason: `version ${target} is already ${state}; nothing was changed` };
  if (DONE.has(state)) return { action: 'stop', reason: `version ${target} is already released (${state})` };
  return { action: 'stop', reason: `version ${target} has an unknown state ${state}; nothing was changed` };
}

export function missingAgeRatingFields(attributes) {
  return Object.entries(attributes)
    .filter(([key, value]) => value === null && !OPTIONAL_AGE_FIELDS.has(key))
    .map(([key]) => key);
}

export function editableAppInfo(appInfos) {
  return (
    appInfos.find((i) => {
      const state = i.attributes.state ?? i.attributes.appStoreState;
      return state !== 'READY_FOR_DISTRIBUTION' && state !== 'REPLACED_WITH_NEW_INFO';
    }) ?? null
  );
}

// A DEVELOPER_REJECTED version is updated (build and notes) but never submitted from here:
// the spec allows a new submission only for a version in PREPARE_FOR_SUBMISSION.
export function reviewBlockers({ versionState: state, buildState, buildAttached, notesSet, missingAge, openSubmissions, appInfoFound }) {
  const blockers = [];
  if (state !== 'PREPARE_FOR_SUBMISSION') {
    blockers.push(`the version is ${state}; only a version in PREPARE_FOR_SUBMISSION is sent to review from here`);
  }
  if (buildState !== 'VALID') blockers.push(`the build is ${buildState}, not VALID`);
  if (!buildAttached) blockers.push('the build is not attached to the version');
  if (!notesSet) blockers.push('the release notes (whatsNew) are not set');
  if (!appInfoFound) blockers.push('no editable app info was found');
  if (missingAge.length) blockers.push(`the age rating has unanswered questions: ${missingAge.join(', ')}`);
  for (const s of openSubmissions) blockers.push(`review submission ${s.id} is ${s.attributes.state}`);
  return blockers;
}
