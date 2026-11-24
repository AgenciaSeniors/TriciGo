# Review areas and checklists

One definition of what is sensitive in TriciGo, read by every reviewer:

- the Claude reviewer agents the author runs before asking for a review,
- the reviewer agent of each touched area (`.claude/agents/reviewer-<area>.md`, read-only), run by
  the author before the cross-review,
- the local cross-review by the opposite model before the PR (`.claude/skills/cross-review-tricigo`,
  the same file in `.agents/skills/` for Codex), which prints the `Cross-review:` line the PR gate
  checks; a plan that touches money, dispatch or access is reviewed first with `cross-plan-tricigo`,
- the Codex review bot on GitHub (through the summary in the root `AGENTS.md`).

## Which checklists apply to a change

    pnpm review:areas                       # this branch against origin/master
    node scripts/review-areas.mjs --json    # machine output

The default (`--base`/`--head`) asks git directly and is the safe way. If you feed paths yourself, use
`git -c core.quotePath=false diff --name-only --no-renames -z A...B | node scripts/review-areas.mjs --stdin`:
without `core.quotePath=false` git quotes accented names and they match nothing, and without
`--no-renames` a moved file only counts under its new path.

The map is `areas.json`: path regexes plus words of migration file names
(`00637_wallet_shortfall_pays_cash.sql` is money because of `wallet` and `cash`). Docs and test files
never count, except the checklists in `docs/review/` and `AGENTS.md`, which are the review rules
themselves and count as access. `general.md` applies to every PR.

## Changing the map

Edit `areas.json` and run `pnpm test:review-areas`. The tests fail when a path regex matches no
tracked file (a typo or a renamed folder) or a checklist file is missing. A new area needs its
checklist file in the same PR.

Every file under the folders in `mustClassify` (API services, the tab screens, app services, hooks
and stores, the admin lib) has to match an area or be listed in `notSensitive`; the tests fail on a
new file nobody classified. Each name inside a `( | )` group has to match a tracked file. The map,
its library and its CLI are in the access area, so a PR that changes them needs the cross-review.

A file that calls an API service (`walletService.…`, `adminService.…`) also counts in that service's
areas, whatever folder it lives in; that is how screens in the apps, the web and the panel are
covered. Checklists in `docs/review/` and `AGENTS.md` are in the access area.

`notSensitive` means "not sensitive by its path". A file on that list still enters an area when it
calls a sensitive service.

## Writing a checklist item

Each item is a check and a way to prove it: a command, a query or a test. "Looks fine" is not a
proof. When a bug teaches something new, add the item in the PR that fixes it, with the CLAUDE.md
section or PR that tells the story.

## Severity

- **P0**: breaks use, operations or data broadly (money lost or created, rides stuck for
  everyone, data of one user readable by others).
- **P1**: must be fixed before merging (security hole, data loss, regression, acceptance not met,
  a change without tests that needed them).
- **P2**: should be fixed, does not block.
- **P3**: minor improvement.

## The PR gate

`.github/workflows/pr-gate.yml` runs `scripts/check-pr.mjs` on every PR, and again when its
description is edited. It runs on `pull_request_target`, so GitHub uses the workflow as it is on
`master`, and the script and the map are taken from `master` too: a PR cannot edit the gate that
judges it. A PR that changes the gate is judged by the old one; its rules apply from the next PR.
The areas are the union of `master`'s map and the PR's map, so a PR can add areas but never remove
them. It fails when:

- a template section is empty (HTML comments and empty code fences do not count), "Native and OTA"
  has not exactly one box ticked, or "Final check" has a box unticked;
- the PR changes source and adds or changes no test (deleting one does not count), without a line
  `No tests because: <reason>`;
- it edits, deletes or moves out of `supabase/migrations/` a migration already on `master` without
  `Migration edit: <path> <reason>` (a rename with the very same blob is fine);
- a new migration takes a number used on `master` as it is now, by an older open PR, or by another
  new migration of the same PR;
- it adds, changes, deletes or renames a file under `.github/workflows/` or `.github/actions/`
  without `Workflow edit: <path> <reason>` (for a rename, a line for either path; the path may be
  in backticks). A PR runs its own copy of every `pull_request` workflow, and this repository
  cannot require workflows from `master` (that ruleset rule is for Enterprise organizations), so an
  edited workflow could turn a required check green without checking anything; the line puts the
  change in front of the reviewers;
- it touches an area and the description has no `Cross-review: <verdict> <work-id> <sha>` line, the
  sha is not a commit of the PR, or a file the PR changes in an area changed after it. A file
  only `master` changed, brought in by merging `master` into the PR, does not count; a file of an
  area that both the PR and `master` changed does, even after a clean merge, because the check goes
  by path (`cross-review-tricigo.mjs line --strict` says so before the gate does). Required from 2026-11-22 to 2026-11-24 (`crossReview.required`
  in `areas.json`, now `false` for a while); with it `false` the rule only warns. The line comes from the
  `cross-review-tricigo` skill.

What the line does not cover: the other required checks run on `pull_request`, so the code they
run comes from the PR (its `package.json` scripts, its install hooks, its `run.sh` files), on a
runner where it can do anything. Those workflows take their scripts from `master` right before
using them, which guards against mistakes, not against a PR set on cheating. Only this gate,
which runs from `master` and never runs the PR's code, resists that; the rest is review.

A file name with a line break stops the gate (exit 2): `git cat-file --batch` reads one name per
line, so such a name could hide the files after it.

Locally: `node scripts/check-pr.mjs --base origin/master --head HEAD --body-file <description.md>`.
