---
name: cross-review-tricigo
description: TriciGo code review by the opposite model (Codex reviews what Claude Code wrote, Claude Code reviews what Codex wrote) with executed evidence, ending in the `Cross-review:` line the PR gate reads. Use before opening or updating a TriciGo PR whose branch touches a review area (`pnpm review:areas` lists them: money, access, schema, dispatch, edge-functions, native). Not for docs-only or copy-only changes outside docs/review/.
---

# Cross-review (TriciGo)

The model that wrote a change does not approve it. The opposite model reads the commits, runs the
checks itself, and gives a closed verdict. This skill is the TriciGo layer over the runner of the
personal `cross-review` skill: it hands the reviewer the TriciGo checklists and commands, and turns
the recorded verdict into the line the PR gate checks (`scripts/lib/pr-gate.mjs`,
`checkCrossReview`):

```
Cross-review: <APPROVED|APPROVED_WITH_RESERVATIONS|FIX_CONFIRMED> <work-id> <sha>
```

Design and decisions: `docs/superpowers/plans/2026-11-21-pr-validators-3-cross-review.md`.

## When it is required

Whenever `pnpm review:areas` lists an area for the branch. The PR gate required it from
2026-11-22 to 2026-11-24 (`crossReview.required` in `docs/review/areas.json`). It is `false` for a
while now, so a missing or stale line only warns. Changes to the review rules themselves
(`docs/review/`, `AGENTS.md`, this skill, the reviewer agents, `scripts/cross-review-tricigo.mjs`)
are in the access area, so they need it too. A plan for a change that touches money, dispatch or
access, or crosses several modules, is reviewed first with `cross-plan-tricigo`.

Run the read-only reviewer agents of the touched areas first (`.claude/agents/reviewer-<area>.md`)
and fix what they find, so a cross-review round is not spent on the obvious. They do not replace
it: they are the author's own model.

If `CROSS_REVIEW_DEPTH` is greater than zero you are the reviewer of another review: do not run
this skill; return only the verdict asked for.

## Prerequisites

- The personal `cross-review` skill (runner state version 3) for the calling agent: Claude Code
  `~/.claude/skills/cross-review`, Codex `~/.agents/skills/cross-review`.
  `node scripts/cross-review-tricigo.mjs runner` prints the runner path or says it is missing.
- Both CLIs installed and logged in (`codex login status`; `claude` and `/login`), Python 3.9+.
- **Claude Code is the author** (Codex reviews): Codex uses its native Windows sandbox. If a round
  fails because Codex "could not create a process", check with
  `codex exec --sandbox workspace-write --skip-git-repo-check "Run node -v and print its output"`.
  On 2026-11-21 the first round failed that way while other Codex sessions were open and passed
  when run again.
- **Codex is the author** (Claude Code reviews): on native Windows the runner refuses Claude with
  the default sandbox. Run from WSL2, or pass `--sandbox danger-full-access` to the runner with
  `--repo` pointing at a disposable worktree of the commit (`git worktree add ../review-<id> <sha>`).
  `context` prints this when it applies. Never point `danger-full-access` at your own checkout.

## Rules that do not change

- Round 1 ends in `APROVADO`, `APROVADO_COM_RESSALVAS` or `BLOQUEADO`. Round 2 only after a block,
  only for the original blockers and the regressions of the fix. Two rounds per work-id; a third
  reviewer call in the same family needs `--rodada-extra "<reason>"` and Eduardo's OK.
- The reviewer only reads and runs; it never edits. Approving needs a passing test it ran plus one
  case outside the author's list; blocking needs a reproduction.
- An operational failure (timeout, CLI not logged in, invalid JSON) is never an approval. Fix the
  cause and run the same command again: a failed attempt does not count as a round.
- Check every finding in the code before fixing it, and look for the same class of defect in the
  places the reviewer did not name.
- No secret or real personal data in the note, the test evidence or the PR text. The repository is
  public. Keep the note and the evidence outside the repository.

## Round 1

1. Commit everything. A code review reviews commits: `context` refuses uncommitted changes and
   names the reviewed commit in the verdict.
2. Pick a work id, the branch slug (`[A-Za-z0-9._-]`), and keep it for round 2.
3. Write a factual note outside the repository: goal, acceptance criteria, decisions, risks,
   doubts, scope. No defence of the implementation.
4. Build the context once to see the areas and the commands:
   ```bash
   node scripts/cross-review-tricigo.mjs context --work-id <id> --note <note.md> --out <ctx.md> --caller claude
   ```
   (`--caller codex` inside Codex.)
5. Run the commands the context lists that apply, and save their output in one file outside the
   repository. If the environment stops one, say so in the note; never invent output.
6. Build it again with the evidence; it prints the two runner commands:
   ```bash
   node scripts/cross-review-tricigo.mjs context --work-id <id> --note <note.md> --out <ctx.md> --tests <tests.txt> --caller claude
   ```
7. Run the printed `start` command in the background (Claude Code: `run_in_background`), then the
   printed `wait` in the foreground. `wait` blocks up to 9 minutes: exit 3 means still running,
   call it again; 0 means the verdict is ready and prints the `result` and `state` paths; 1, 2 or 4
   are operational failures. Do not end your turn while the round runs.
8. Read the `result`:
   - `APROVADO` or `APROVADO_COM_RESSALVAS`: go to "Put it in the PR".
   - `BLOQUEADO`: check each finding, fix, commit, run the tests, and go to round 2.

## Round 2

1. Write a short fix note: each finding, what was changed, how it was checked.
2. Build the round 2 context; it prints `verify` with `--range <round 1 sha>..<new head>`:
   ```bash
   node scripts/cross-review-tricigo.mjs context --round 2 --state <state.json> --work-id <id> --note <fix-note.md> --out <ctx2.md> --tests <tests2.txt> --caller claude
   ```
3. Run `verify` in the background and `wait --rodada 2`.
   - `FIX_CONFIRMADO`: go to "Put it in the PR".
   - `FIX_NAO_CONFIRMADO`: the work id closes blocked. Fix what is left without a new review, say
     so in the PR, and ask Eduardo: the PR has no verdict line, so the gate stays red until he
     decides (a third round with `--rodada-extra`, or the emergency path of the `master`
     protection).

## Put it in the PR

```bash
node scripts/cross-review-tricigo.mjs line --state <state.json>
```

It prints the line, and the reservations to paste under it. In the PR's `## Cross-review`
section: the line, the reservations you accept and why, and one or two sentences of what the
reviewer checked. `line` refuses a plan review, a lite review, a block, a round recorded by hand,
a round on a dirty tree, a review that did not use `--scope range` from the merge base, and a sha
that is not in `HEAD`. It warns when a file of a review area changed after the reviewed commit,
because the gate will ask for a new review (`--strict` makes that an error).

After the verdict, a commit that changes a file of a review area makes the line stale: the gate
flags it. Review again with a new work id (`<id>-v2`, counted in the same family).

**Never rebase the branch after the review.** A rebase rewrites the commits, the reviewed sha
leaves the PR, and the gate refuses the line. The protection of `master` does not require the
branch to be up to date, so usually nothing is needed. If the branch has to catch up (a conflict),
merge `master` into it (`git merge origin/master`). A file only `master` changed does not count.
A file of a review area that both `master` and the branch changed does count, even after a clean
merge, because the gate compares files changed after the review by path: the line goes stale and
the change needs a new review. Run `node scripts/cross-review-tricigo.mjs line --state <state.json>
--strict` after the merge to know before the gate does.

## Where things are

- The runner keeps each review in `<git common dir>/cross-review/<work-id>/` (for a worktree of the
  main checkout, `C:\Users\Eduardo\TriciGo\.git\cross-review\`): `state.json`, `round-N.json`
  (the verdict), `round-N.log` (the reviewer's whole output), `round-N-prompt.md`.
- The checklists: `docs/review/general.md` and `docs/review/<area>.md`. The rules they cite are in
  CLAUDE.md.
