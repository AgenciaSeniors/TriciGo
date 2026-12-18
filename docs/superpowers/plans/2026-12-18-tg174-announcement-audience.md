# TG-174 — Keep audience fields out of announcement edits

Status: proposed, pending independent access review. No permission, storage,
notification or application changes in this branch.

## Before implementation

1. Reproduce the title-only edit with the actual form and a synthetic HTTP
   backend. Model an unchanged audience, a city reassigned while the editor is
   open, a global announcement narrowed to a city and a global control.
2. Compare the captured request with an isolated call to the existing partial
   update method. Verify the target row and distinguish an absent property
   from an explicit null. Do not change the page for this experiment.
3. Check the insert contract, active switch and separate notification timestamp
   write. Record the implementation steps, acceptance criteria and evidence for
   a reviewer. Stop before implementation while access review is unavailable.
