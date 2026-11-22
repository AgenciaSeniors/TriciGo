---
name: cross-plan-tricigo
description: TriciGo plan review by the opposite model (Codex reviews a plan Claude Code wrote, Claude Code reviews one Codex wrote) before any code is written. Use for a TriciGo change that touches money, dispatch or access, or crosses several modules, after the plan is written in docs/superpowers/plans/ and before implementing it. The code is reviewed later with cross-review-tricigo.
---

# Cross-plan (TriciGo)

The plan is reviewed by the opposite model before implementation, against the TriciGo checklists
of the areas it will touch. Same runner, same rules and same prerequisites as
`cross-review-tricigo` (read its "Prerequisites" and "Rules that do not change"); only the
differences are here.

## When it is required

Before implementing a change that touches money, dispatch or access, or crosses several modules.
Docs-only and copy-only changes skip it, except changes to the review rules themselves
(`docs/review/`, `AGENTS.md`, the review skills and agents).

## Steps

1. Write the plan in `docs/superpowers/plans/<date>-<topic>.md`: goal, acceptance, files, risks,
   how it will be validated, and a section "Verification commands for the reviewer" with commands
   the reviewer can run today (files that exist, code excerpts, the current suites). A plan review
   needs at least one executed check that passes to approve.
2. Write a short factual note outside the repository: what the plan is for and what is uncertain.
3. Build the context. Before the code exists, `pnpm review:areas` sees nothing, so name the areas
   the plan will touch (`money`, `access`, `schema`, `dispatch`, `edge-functions`, `native`, or
   `none`):
   ```bash
   node scripts/cross-review-tricigo.mjs context --kind plan --work-id <id>-plan --plan-file <plan.md> --areas <id,id> --note <note.md> --out <ctx.md> --caller claude
   ```
4. Run the printed `start` command in the background and the printed `wait` in the foreground, as
   in `cross-review-tricigo` round 1.
5. `APROVADO` or `APROVADO_COM_RESSALVAS`: implement. `BLOQUEADO`: check each finding against the
   repository, adjust the plan, then round 2:
   ```bash
   node scripts/cross-review-tricigo.mjs context --kind plan --round 2 --state <state.json> --work-id <id>-plan --plan-file <plan.md> --areas <id,id> --note <fix-note.md> --out <ctx2.md> --caller claude
   ```
   which prints `verify ... --plan-file`. `FIX_CONFIRMADO`: implement. `FIX_NAO_CONFIRMADO`: fix
   what is left in the plan without a new review, and say so in it.
6. Add a short "Plan review" section to the plan: the work id, each round's verdict, the findings
   and how they were fixed.

Nothing of the delivery is edited before the verdict: only the plan, the note and the runner's
state. A plan review never produces a `Cross-review:` line (`line` refuses it): the PR records it
by the plan path and the "Plan review" section.

## Example

`docs/superpowers/plans/2026-11-21-pr-validators-3-cross-review.md` was reviewed this way
(work id `pr-validators-3-plan`): round 1 blocked on three findings and two reservations, round 2
confirmed two of them, and the one left was fixed without a third round.
