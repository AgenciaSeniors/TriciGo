# TG-38 driver support cases

D30 in TG-32 rules out unverified support hours and deadlines, fuel
benefits and posting trip details to a group. The offline set checks
deadlines but leaves the other three commitments untested.

1. Add a failing check for each of the three missing questions and its
   human grading rule. Verify no account tools, actions or writes are
   expected. A reviewer must still judge the answer text.
2. Extend one existing question per relevant topic without changing the
   90 IDs, proposal types, locales or review sample size. Keep the old
   topic in each question. Show how to distinguish the staff schedule
   from an approval deadline and a private offer from a group post.
3. Run the command below before and after the change. Check stale sheets
   and an unsolicited group post. Repeat with the current master tree.

```sh
node --test --test-concurrency=1 scripts/qa/driver-assistant*.test.mjs
```

Only synthetic fixtures are in scope. No provider call, budget change,
product service, publication, account lookup or real reply is needed.
