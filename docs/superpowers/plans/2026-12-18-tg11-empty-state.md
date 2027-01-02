# TG-11 · Shared empty state

Use the driver screen harness at 373eda8d to exercise the real EmptyState
and Button in both layouts. Verify that optional copy and actions are
absent when omitted, a retry has one accessible name, and a successful
retry replaces the error without triggering another attempt. Simulate
a failed retry before recovery. Prove the assertions with isolated
mutations. Do not change screen styling or product behavior.

## Results

The two variants render the title alone without a phantom action. When
the action is present, the harness checks for one named button. The first
press updates the description while the error remains. A second press
recovers to a confirmed empty list. The button and error must disappear.

Changing the button label, ignoring the handler and removing the optional
description in three disposable copies each failed both retry cases. Both
title-only controls continued to pass. The unmodified component passed
all four checks. TypeScript, focused lint and translation parity passed.

Run `../../node_modules/.bin/vitest run sharedEmptyState.screen --maxWorkers=1`
from apps/driver. The harness verifies the rendered name and behavior.
Screen reader announcements, focus and native touch targets still require
device checks. No live request, theme change or production screen edit.
