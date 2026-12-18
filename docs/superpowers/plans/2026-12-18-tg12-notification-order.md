# TG-12 item 13 — driver promotion preferences

1. Check the driver settings screen independently of the rider issue TG-181.
   Keep phone permission granted. Use local storage, a fake HTTP client and
   the real screen. Exercise only the promotions category.
2. Check both starting values, the request body and the persisted value.
   Verify rollback after one failed write. Check a late initial read. Run
   the controls against a disposable copy with the wrong column and
   another with rollback removed before accepting them.
3. Separately hold the response to the first of three changes. Complete
   the next two successfully before returning the first error. Compare
   the switch and the stored choice before and after the stale response.
4. Report reproducible driver failures in the QA register and Jira. Run
   the driver suite, type checks and targeted lint. No messages, real
   accounts, live database, native permission prompts or runtime changes.
