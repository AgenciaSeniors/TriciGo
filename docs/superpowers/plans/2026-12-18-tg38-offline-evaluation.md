# TG-38 · Driver assistant evaluation, offline slice of delivery 2

The driver assistant, the approved FAQ snapshot and the final voices are not available.
Build the repeatable part of the comparison now. No network client, keys, account reads,
app changes, model selection or production writes.

1. Specify the contract with Node tests. The test set must cover all 12 TG-32 driver FAQ
   topics, synthetic account lookups and business boundaries. Keep expected answers out
   of the model inputs. Reject missing, repeated, stale or edited cases and incomplete traces.
2. Derive 60 original prompts from the anonymized themes in TG-32 comments 10013 and 10018.
   Include 20 account scenarios covering all four reader tools and 10 boundary cases.
   Label samples accurately. Do not copy messages from real people or freeze superseded
   product rules, especially the single-vehicle answer changed by TG-6.
3. Generate one offline worksheet per model and voice and a separate reviewer rubric.
   Check the recorded tool reads, action proposal and absence of writes before confirmation.
   Require human grading for accuracy, tone, honesty and independent resolution.
   Report observed cost and resolution per run, with missing evidence distinct from failure.
4. Run positive and negative fixtures through the CLI, run the repository review area check
   and document the manual steps before a real comparison. Leave voice and model choice,
   approved source material, actual runs and launch review with the team.

## Comparing completed worksheets

Extend the same CLI and PR. Require a declared roster, common FAQ and build labels, the
current suite and a complete worksheet for every model and voice pair. Test duplicates,
missing evidence even on failed rows, skew between snapshots and redaction. Preserve
failures in the summary without deciding which model to use. Fix the same 10 routine
and 10 serious case IDs for every voice so reviewers can compare like for like.

## Comparing costs and locating repeated failures

The existing comparison counts failures per model and voice. It drops case IDs
and does not add up the cost of evaluating a model across voices.

1. Test a candidate with two voices failing the same case and a different
   candidate with the same total failures on different cases. Permute rows and
   worksheets. Preserve case IDs in canonical suite order and never copy raw
   responses, actions, tool arguments or reviewer notes to the report.
2. Report total cost and counts per model in roster order. Count each graded
   turn once. Reject any sum that exceeds the exact integer range, even when
   all individual worksheets are valid. Keep the one-dollar target per run.
3. Exercise the comparison with synthetic inputs for three models. Verify
   reproducible output, strict exit codes, and that no external calls are made.
   Keep the selection of the model and voices with the product owner.
