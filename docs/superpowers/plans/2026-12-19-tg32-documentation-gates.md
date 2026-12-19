# TG-32 — Enforce screen coverage and document visible changes

Status: proposal for access and native review. No workflow, gate, template,
package script or publishing change is active in this PR.

## Before implementation

Measure the impact on open pull requests, including those that predate the
registry. Exercise the existing coverage checker in isolated Git fixtures.
Check both the positive and negative cases of the proposed description rule
against synthetic diffs. Preserve older PRs under the December 6 decision in
Jira comment 10262. Keep CMS publication out of this change.

### Local observations

- On d9899c48 the inventory has 228 screens, 87 features, nine exceptions
  and no pending features. All 15 check-docs Git fixtures passed, including
  the negative case of an unregistered page.
- In a December 19 sample of 81 open PRs through #1728, every file list
  matched changedFiles. Excluding test paths, 35 touched Expo app files
  or Next pages, 16 touched locale JSON and eight included migration SQL.
  The union was 39. None of those bodies had a populated Docs or No docs
  because line. This is a file heuristic, not a finding that all 39 need
  new articles. Layouts and internal SQL can be false positives.
- Replayed the existing gate against the actual web blog change 6b482aec
  with its body, then with a local copy naming a nonexistent help article.
  Both returned 0. The current gate has no documentation rule. A replay
  with the proposed rule and a new PR timestamp must reject both until
  the author supplies a valid declaration. No live description was edited.

## Proposed rollout

1. **Local and CI inventory.** Add check:docs and test:docs aliases for
   the existing Node commands. Run fixtures first. The present CI checkout
   is shallow. For PRs provide the actual base and head histories and
   compare their merge base, not a shallow synthetic merge. On master
   compare the previous push commit when available. Fail clearly on a
   missing baseline. Do not silently substitute HEAD. Keep this separate
   from the trusted description check. No new permissions or publish step.
2. **Dry run and cutoff.** Add a Documentation section to the PR template
   with the two alternatives below. Trial the rule without enforcement,
   rerun the impact sample and record the activation instant in UTC on
   master only after review. Pass the original GitHub PR created_at
   through the workflow and CLI. Reopening or editing an earlier PR must
   never change its eligibility. Exempt the rule's own rollout. Do not
   fail old branches merely because they predate the registry.
3. **Trusted description check.** Keep pull_request_target read-only.
   Run only master scripts with Git objects as data. Reuse the existing
   changed paths and blobs. Never read or execute the PR's scripts,
   install its packages or interpolate body text into shell commands.
   Keep the current full-list fallback and avoid extra GitHub requests.
4. **Scope.** Start with screen additions and edits, including route
   moves, locale strings and behavior-changing migrations. For SQL,
   request a reason for internal-only changes instead of guessing meaning
   from the filename. Exclude tests, docs-only changes and deleted paths
   as evidence of an article update. Check both sides of a screen rename.
   Have reviewers check visible changes inside an existing shared component.
5. **Declaration.** For an in-scope diff require exactly one populated
   line outside examples and code fences. Docs: lists changed, surviving
   article paths under docs/help or docs/features, not the registry alone.
   No docs because: explains why user instructions remain correct. A
   reviewer judges that explanation. List any missing file in the result.
   The inventory still rejects an unregistered new screen even with a reason.

## Acceptance and recovery

Exercise these cases with isolated Git histories before enabling either
check. Keep coverage failures separate from missing-history errors.

| Scenario | Expected result after activation |
| --- | --- |
| Earlier PR synchronized after rollout | Existing description rules only |
| New PR, same web change as the replay, missing or invented article | Fail with an actionable message |
| Same change plus edited Spanish guide named in the body | Pass the declaration check |
| Text correction with a specific reason and no new screen | Pass, review the explanation |
| Empty reason, conflicting lines, deleted file or comment-only example | Fail the declaration check |
| New Expo screen with no registry entry | Fail inventory even with a reason |
| Optional translation absent | List the gap without blocking Spanish |
| Unknown PR date, shallow history, incomplete path list | Report a setup error, never a false pass |

Test the actual workflow invocation as well as the parser, including a
fork PR, an edited description and an older reopened PR. If the rollout
blocks unrelated PRs, revert enforcement through a reviewed PR while
retaining the local checks. Do not disable unrelated gates.

## Required review

The intended implementation reaches access (CI, PR gate and trusted Git
helpers) and native classification (root package.json). Package scripts
alone should add no native dependency. Confirm fingerprints in CI.
An access plan review by the opposite model is pending. No implementation,
review verdict, cutoff date, rollout, CMS permission or production action
is included here.
