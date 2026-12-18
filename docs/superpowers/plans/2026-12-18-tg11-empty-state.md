# TG-11 · Shared empty state

Use the driver screen harness at 373eda8d to exercise the real EmptyState
and Button in both layouts. Verify that optional copy and actions are
absent when omitted, a retry has one accessible name, and a successful
retry replaces the error without triggering another attempt. Simulate
a failed retry before recovery. Prove the assertions with isolated
mutations. Do not change screen styling or product behavior.
