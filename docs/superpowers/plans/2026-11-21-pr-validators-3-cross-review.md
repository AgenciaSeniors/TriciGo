# PR validators, part 3: cross-review skills and reviewer agents

Work ID: `pr-validators-3-cross-review`. Spec: `docs/superpowers/specs/2026-11-20-pr-validators-and-promotion-design.md`
§2.2, §2.3, §4 and "Delivery order" item 3. Parts 1 and 2 are merged (#1222 to #1249) and `master`
is protected with 8 required checks.

## Plan review

Reviewed by Codex with the cross-review runner (`--kind plan`, work-id `pr-validators-3-plan`).
Round 1 blocked on three findings (a plan approval could become a gate line; a plan context has no
areas before the code exists; the new tooling sat outside the map, made worse by the `.md` ignore
rule) and two reservations (reuse the CI's rehearsal planner; the Codex-author case on Windows).
All five were checked against the repository and fixed. Round 2 confirmed B2 and B3 and returned
`FIX_NAO_CONFIRMADO` on B1: `line` still accepted an approved `scope: working` state. That was
fixed in decision 5 without a third round, as the method says (two rounds per work-id; what is
left after round 2 is fixed without a new review). A first attempt at round 1 failed because
Codex's Windows sandbox could not start processes; a one-line `codex exec` check passed and the
same command was run again, which does not count as a round.

## As built (2026-11-22)

- The fingerprint commands follow the files `review-areas.mjs` puts in `native` (both apps for a
  file outside them: root `package.json`, `pnpm-lock.yaml`, `patches/`), not a second copy of the
  map's native paths, and write to the temp folder. The table in Task 2 is kept for the other rows.
- `line` also refuses a commit master already has (the gate's own rule), and checks the dirty and
  hand-recorded marks on every round, not only the last (code review B1).
- Printed paths use forward slashes on Windows (Git Bash eats backslashes) and go in single quotes
  when they hold shell characters.
- The reviewer's context says never to touch production.
- End to end on this PR: reviewer agents of access and native, then the code review
  `pr-validators-3-cross-review` (round 1 blocked on B1, round 2 `FIX_CONFIRMADO` on 97f5effe), and
  the line checked against the real gate with `required: false` and with a local probe base set to
  `true`. Details in the PR description.

## Goal

An author (Claude Code or Codex) working in TriciGo can get the change reviewed by the opposite
model with one documented flow, and paste a verdict line that the PR gate accepts:

```
Cross-review: <APPROVED|APPROVED_WITH_RESERVATIONS|FIX_CONFIRMED> <work-id> <40-hex sha>
```

The gate already parses and checks that line (`latestVerdict`, `checkCrossReview` in
`scripts/lib/pr-gate.mjs`): the sha must be a commit of the PR, and no file of a review area the PR
changes may have changed after it. Today the rule only warns, because `docs/review/areas.json` has
`crossReview.required: false`.

## What exists and is reused

- **The runner.** The personal `cross-review` skill (`~/.claude/skills/cross-review` for Claude Code,
  `~/.agents/skills/cross-review` for Codex, identical copies, state version 3) has
  `scripts/cross_review.py` with `start`, `verify`, `wait`, `record`, `recover`. It already enforces
  the rules the spec asks for: opposite model through its CLI, closed verdict
  (`APROVADO | APROVADO_COM_RESSALVAS | BLOQUEADO`, round 2 `FIX_CONFIRMADO | FIX_NAO_CONFIRMADO`),
  two rounds per work-id, approval only with an executed passing test, a family cap of two reviewer
  calls, operational failure never counts as approval, secrets redacted. It records each round in
  `<git-common-dir>/cross-review/<work-id>/state.json` with `rounds[].result.decision`,
  `rounds[].head_sha`, `rounds[].dirty`, `mode` (`lite` or not) and `manual_intervention`.
- **The area map.** `node scripts/review-areas.mjs --base origin/master --head HEAD --json` returns
  the areas a branch touches, each with its checklist path and files (union of the call graph).
- **The checklists.** `docs/review/general.md` plus one per area (`money`, `access`, `schema`,
  `dispatch`, `edge-functions`, `native`).

## Decisions

1. **A thin TriciGo layer over the installed runner, not a copy of it.** The runner is 2,420 lines
   with a 2,070-line test suite maintained outside this repository, and the repository is public.
   A copy would drift and would publish tooling whose origin is not this project. The TriciGo part
   is small: which checklists and commands the reviewer gets, and turning the recorded verdict
   into the English line the gate reads. Cost: an author needs the personal skill installed
   (documented as a prerequisite; the TriciGo script says so and exits 2 when it is missing).
2. **State stays where the runner puts it**, `<git-common-dir>/cross-review/<work-id>/`. The spec
   said `~/.tricigo-reviews/<work-id>/`; the runner does not take a state root, and its location is
   already outside the tracked tree and shared by every worktree of the checkout. The spec is
   updated to say so.
3. **A code review always reviews commits.** `context` refuses a dirty tree and the printed runner
   command uses `--scope range --range <merge-base>..HEAD`. That way the recorded `head_sha` is the
   commit that was reviewed, which is what the gate needs. `line` refuses a round recorded with
   `dirty: true`.
4. **The reviewer gets the checklists inline and CLAUDE.md by reference.** `general.md` and the
   touched area checklists go into the context file; CLAUDE.md (about 700 KB) does not. The context
   tells the reviewer to grep CLAUDE.md for the sections the checklists cite.
5. **`line` only prints approvals of a code review that the runner validated.** It refuses:
   `state.kind` other than `code` (a plan approval never becomes a gate line: the runner reviews a
   plan without a diff, so its approval says nothing about the commits), lite mode, no rounds,
   a last decision that is not an approval, a round with `manual_intervention`, a `head_sha` that
   is not 40 hex, and a `head_sha` that is not an ancestor of `HEAD`. It also refuses a state whose
   `scope` is not `range` (a `working` or `staged` review of a clean tree saw no diff at all), and
   one whose recorded `range` is not `<A>..<B>` with full shas where `B` is round 1's `head_sha`
   and `A` is an ancestor of `merge-base(origin/master, B)`, so round 1 saw every commit of the
   branch up to `B`. That is why `context` prints the range with both shas, never `HEAD`. The
   runner does not record round 2's range (only round 1's, at `start`), so for a
   `FIX_CONFIRMADO` line `line` checks that round 2's `head_sha` descends from round 1's, and the
   skill prints the `verify` command with `--range <round 1 head_sha>..<new head sha>`.
   **What `line` protects against:** mistakes, not an author faking the record. `state.json` lives
   in the author's `.git` and can be edited; the gate cannot read it. The second line of defence is
   the PR itself: the reviewer's result is quoted in the description, and the Codex bot and Eduardo
   read the PR. It warns (exit 0, line still
   printed, warning on stderr) when files of a review area changed between `head_sha` and `HEAD`,
   because the gate will flag them; with `--strict` that is an error. Reservations are printed
   under the line so the author can paste them.
6. **Skills in both agents' folders, kept equal by a test.** `.claude/skills/<name>/SKILL.md` and
   `.agents/skills/<name>/SKILL.md` (Codex scans `.agents/skills` from the working directory up to
   the repository root). `.gitignore` ignores `.claude/` today; it becomes `.claude/*` plus
   `!.claude/skills/` and `!.claude/agents/`, so worktrees, plans and `settings.local.json` stay
   ignored.
7. **A plan review names its areas.** Before the implementation exists, `review-areas.mjs` sees no
   change (on this branch it returned `{"areas":[]}`). `context --kind plan` therefore takes
   `--areas <id,id,…|none>` (ids validated against `areas.json`) and inlines those checklists plus
   `general.md`; the clean-tree and `HEAD ≠ merge base` checks apply only to `--kind code`.
8. **The review tooling is in the access area.** `access.paths` gets
   `^scripts/(cross-review-tricigo)\.mjs$`, `^scripts/lib/cross-review-tricigo\.mjs$`,
   `^\.claude/(skills|agents)/` and `^\.agents/skills/`, and the `ignore` rule that skips `.md`
   files gets the same three folders as exceptions (today it skips every `.md` outside
   `docs/review/` and `AGENTS.md`, so a `SKILL.md` or an agent would never count). A later change to
   the skills, the agents or the line emitter then needs its own cross-review, and moves the files
   of a reviewed sha.
9. **Who reviews whom on this machine.** Claude Code as author: Codex reviews with its native
    Windows sandbox. Codex as author: the runner refuses Claude as reviewer with `workspace-write`
    on native Windows (`cross_review.py:657`), so the skill says to run it from WSL2, or with
    `--sandbox danger-full-access` and `--repo` pointing at a disposable worktree of the commit.
    `context` checks this before printing the runner command (caller `codex` on `win32` without
    `CROSS_REVIEW_SANDBOX` or WSL) and says so, instead of letting the round fail.
10. **Making the cross-review required is its own last step, with Eduardo's OK.** Setting
   `crossReview.required: true` makes every open PR that touches an area red at its next gate run
   (the release PR #1237 touches `native`). It is a one-line PR after this one is merged and the
   flow has been used once.

## Files

| File | What |
|---|---|
| `.gitignore` | `.claude/` becomes `.claude/*`, `!.claude/skills/`, `!.claude/agents/` |
| `docs/review/areas.json` | decision 8: the tooling paths in `access` and the `.md` ignore exceptions |
| `scripts/lib/cross-review-tricigo.mjs` | Pure functions: `validationCommands(paths)`, `buildContext(...)`, `verdictLine(state, checks)`, `decisionToEnglish(d)` |
| `scripts/cross-review-tricigo.mjs` | CLI: `context`, `line`, `runner` (prints the runner path) |
| `scripts/cross-review-tricigo.test.mjs` | Unit tests of the library and CLI tests on a throwaway repository, plus the skill and agent consistency tests |
| `package.json` | `review:cross` and `test:cross-review` scripts |
| `.claude/skills/cross-review-tricigo/SKILL.md`, `.agents/skills/cross-review-tricigo/SKILL.md` | The code review flow |
| `.claude/skills/cross-plan-tricigo/SKILL.md`, `.agents/skills/cross-plan-tricigo/SKILL.md` | The plan review flow (same runner, `--kind plan`) |
| `.claude/agents/reviewer-<area>.md` × 6 | Read-only reviewer per area (Read, Grep, Glob, Bash), findings P0 to P3 with proof |
| `CLAUDE.md`, `docs/review/README.md`, `.github/pull_request_template.md`, the spec | How to run it and when it is required |
| `.github/workflows/ci.yml` | Runs `pnpm test:cross-review` next to `test:pr-gate` (needs a `Workflow edit:` line) |

## Tasks

### Task 1: ignore rules

- [ ] Change `.gitignore` as in decision 6.
- [ ] Prove: `git check-ignore -v .claude/worktrees/x .claude/settings.local.json .claude/plans/x`
  prints all three; `git check-ignore .claude/skills/x/SKILL.md .claude/agents/x.md` prints
  nothing (exit 1).

### Task 2: the library, test first

`validationCommands(paths)` returns the commands an author and a reviewer run for the changed
paths. Always `pnpm lint` and `pnpm check-types`. Then, by prefix:

| Changed path | Command |
|---|---|
| `apps/client/` | `pnpm --filter @tricigo/client test` |
| `apps/driver/` | `pnpm --filter @tricigo/driver test` |
| `packages/api/`, `supabase/functions/` | `pnpm --filter @tricigo/api test` |
| `packages/utils/` | `pnpm --filter @tricigo/utils test` |
| `apps/web/`, `apps/admin/` | `pnpm --filter @tricigo/web build` / `pnpm --filter @tricigo/admin build` |
| `supabase/migrations/`, `supabase/tests/` | the runs `planRehearsals` (`scripts/ci/lib/rehearsal-plan.mjs`, the CI's own planner) gives for the change: a new migration with a runner gets RED (`run.sh none` must exit 1 with a `FAIL` line) and GREEN; a modified one or a changed rehearsal folder gets GREEN only; a pure rename and a `rehearsal-exempt` migration get nothing; a planner error is printed as such |
| `scripts/` | `node --test scripts/*.test.mjs scripts/ci/*.test.mjs` |
| `apps/*/app.json`, native deps, `patches/` | the native fingerprint scripts of `scripts/ci/` |
| any i18n locale | `pnpm check:i18n` |

Tests (in `scripts/cross-review-tricigo.test.mjs`), written before the code and seen failing:

- [ ] each row of the table; paths that match nothing give only lint and check-types; no duplicates;
- [ ] migrations through `planRehearsals`: a new migration with a runner, an exempt one without a
  runner, a modified one, a pure rename and a change only in the rehearsal folder;
- [ ] `decisionToEnglish`: the three approvals map, `BLOQUEADO` and `FIX_NAO_CONFIRMADO` throw;
- [ ] `verdictLine` refuses each case of decision 5 (including an approved `kind: plan` state, an
  approved `scope: working` or `staged` state with `dirty: false` and a valid sha, a range ending
  at another sha, a range written with `HEAD`, a range whose start skips commits of the branch,
  and a round 2 sha that does not descend from round 1's), and prints the line for an approved
  round 1 and for a `FIX_CONFIRMADO` round 2 (the line uses the round 2 sha);
- [ ] the map: `areasForChange` puts each new tooling path of decision 8 (the two scripts, a
  `SKILL.md` in each skills folder, an agent) in `access`;
- [ ] `buildContext` contains the author note, every touched area with its files, the full text of
  `general.md` and of each touched checklist, the commands, and the CLAUDE.md instruction; with no
  area touched it still includes `general.md`.

### Task 3: the CLI

- `context --work-id <id> --note <file> [--kind code|plan] [--plan-file <file>] --out <file> [--base origin/master]`
  checks the tree is clean (code kind), that `HEAD` is not the merge base, runs `review-areas.mjs
  --json`, reads the checklists, writes the context file, and prints the exact `start` command
  for the runner with `--scope range --range <merge-base>..HEAD`. Plan kind: no clean-tree check,
  no range, `--plan-file` and `--areas` required (decision 7). `--caller claude|codex` picks the
  runner copy and runs the check of decision 9.
- `line --state <state.json> [--strict]` prints the verdict line and the reservations.
- `runner` prints the runner path for the calling agent (`CLAUDECODE` set: Claude Code's copy,
  otherwise Codex's), or `TRICIGO_CROSS_REVIEW_RUNNER` if set; exits 2 when the file is missing.
- Errors print one line to stderr and exit 2, like the other scripts.
- [ ] CLI tests on a throwaway repository: dirty tree refused; a branch touching
  `packages/api/src/services/wallet.service.ts` gets the money checklist in its context; a plan
  context with `--areas money` gets it with no commits yet, and an unknown area id is refused;
  `line` on a fixture state prints the right line; a stale `head_sha` (not an ancestor) and a plan
  state are refused; `--caller codex` on `win32` without a sandbox choice prints the decision 9
  message.

### Task 4: the skills

`cross-review-tricigo` (code) and `cross-plan-tricigo` (plan), same text in both folders. Each says:
when it is required (code: any area touched; plan: money, dispatch or access touched, or several
modules), the prerequisites (decision 9 included), the steps, the rules that do not change (spec
§2.3). Code: run the commands from `context` and save the output, write the factual note,
`context`, start the runner in the background, `wait`, read the result, fix and `verify` if
blocked, `line`, and the verdict line and accepted reservations go into the PR's "Cross-review"
section. Plan: `context --kind plan --areas …`, the runner with `--kind plan`, and `verify
--plan-file` after a block; it never runs `line`, and the PR records the plan review as the plan
file path plus the verdict in prose, not as a `Cross-review:` line. A test asserts the two copies of
each skill are byte for byte equal.

### Task 5: reviewer agents

`.claude/agents/reviewer-<area>.md` for the six areas. Frontmatter `name`, `description`, `tools:
Read, Grep, Glob, Bash`. Body: read `docs/review/general.md` and `docs/review/<area>.md`, review
`git diff origin/master...HEAD` restricted to the files `review-areas.mjs` lists for the area,
prove each checklist item with the command it names, never edit, report findings P0 to P3 with
file:line and the output that proves them. A test asserts one agent per area in `areas.json`,
each naming its checklist.

### Task 6: docs and CI

- [ ] CLAUDE.md, method section: how to run it (one paragraph), where the state lives, and that
  the reviewer agents run before the cross-review, not instead of it.
- [ ] `docs/review/README.md` and the PR template comment point to the skill.
- [ ] The spec: the state location of decision 2.
- [ ] `ci.yml` runs `pnpm test:cross-review`.

### Task 7: end to end on this PR

- [ ] Run `cross-review-tricigo` on this branch (it touches `access`). Paste the line in the PR.
- [ ] Locally: `node scripts/check-pr.mjs --base origin/master --head HEAD --body-file <body>` shows
  no cross-review warning with the line; with the sha replaced by an older commit of the branch
  that a later commit changed in an area, it warns; with a copy of `areas.json` set to
  `required: true` (a throwaway repository, as in `check-pr.test.mjs`), it exits 1.
- [ ] The run links and the outputs go in the PR description.

### Task 8 (separate PR, after Eduardo's OK): require it

`crossReview.required: true` in `docs/review/areas.json`, and the README sentence that says it only
warns.

## Risks

- **The runner changes.** The TriciGo layer depends on `state.json` fields. `line` checks
  `state.version` is 3 and refuses anything else, so a runner upgrade fails loudly instead of
  printing a wrong line.
- **Review time.** A round takes minutes to half an hour. Every PR in an area will pay it once
  required. That is the cost the spec accepted.
- **Disk.** C: had 1.4 GB free on 2026-11-21. A Codex round in `workspace-write` runs the suites in
  the repository; the plan does not add builds to the context, and the author decides which of the
  listed commands to run.

## Verification commands for the reviewer of this plan

```bash
node scripts/review-areas.mjs --base origin/master --head HEAD --json   # the JSON shape used by context
node --test scripts/check-pr.test.mjs                                    # gate tests, the verdict rules
grep -n "VERDICT\|checkCrossReview" scripts/lib/pr-gate.mjs              # the line format and its checks
grep -n "^.claude" .gitignore                                            # today's ignore rule
python ~/.agents/skills/cross-review/scripts/cross_review.py --help      # runner subcommands
grep -n "def save_round" -A30 ~/.agents/skills/cross-review/scripts/cross_review.py  # state fields used by line
node -e "console.log(require('./docs/review/areas.json').crossReview)"   # required: false today
node -e "console.log(require('./docs/review/areas.json').ignore[0])"     # the .md rule decision 8 widens
grep -n "export function planRehearsals" -A6 scripts/ci/lib/rehearsal-plan.mjs  # the planner Task 2 reuses
grep -n 'state\["kind"\]' ~/.agents/skills/cross-review/scripts/cross_review.py | head -3  # kind is recorded
```
