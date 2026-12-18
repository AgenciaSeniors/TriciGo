# TG-12 item 13 — Two vehicles in Profile → Documents

1. In the real driver profile screen, return two synthetic registrations for
   the same account, one approved and one rejected, newest first. Reverse the
   dates to separate selection of a document from the order of the response.
2. Select a synthetic PDF for the rejected registration. Observe the target
   passed to the upload service using a spy. Never read a file or upload one.
3. Compare the arguments with the service and the vehicle selection rule in
   migration 00745. Record the results and device follow-up. This is QA only.

## Results

The screen tests in `apps/driver/src/screens/__tests__/vehicleDocuments.screen.test.tsx`
exercise the real profile list and the read service on synthetic HTTP.
A and B identify files. In the baseline both are registrations for the
same vehicle. The newer one supersedes the older one. All three tests
passed in descending upload order and failed when the fixture returned
the records in reverse. The picker and compression are simulated and
the upload service is replaced with a spy. No file leaves the test.

## TG-173 reproduction

In a disposable checkout append these cases to the test file above and
run `pnpm --filter @tricigo/driver test vehicleDocuments.screen`. The second
argument to `show` assigns the files to separate vehicles. Both assertions
fail on the current app. Keep them separate until the fix is reviewed.

```tsx
it('keeps the rejection of B visible even when A has a newer registration', async () => {
  await show(false, false);
  expect(screenText()).toContain('QA-B');
});

it('targets B when replacing its rejected registration', async () => {
  await show(true, false);
  expect(screenText()).toContain('QA-B');
  const args = await selectPdf();
  expect(args[5]).toBe('B');
});
```

1. When A is newer the only file shown is A.pdf, verified. The reason
   QA-B and the correction action for B are missing. The read service
   keeps the first document of each type across the account.
2. With B newer the action is present. The call to `uploadDocument` has
   five arguments. The sixth, the vehicle ID, is absent. When that ID is
   missing, `saveDocument` omits it from the insert. For a new registration
   the trigger in 00745 would then choose the active vehicle or the newest
   remaining one if the insert succeeds. This last step is a source reading,
   not an observed change to a vehicle.

On a QA device use two vehicles of the same driver. Keep A selected and
compare both date orders. Inspect the list and the vehicle-specific edit
flow. Verify that only B receives the replacement and returns to review.
Check the vehicle photo and operating license separately. Preserve the
single-vehicle behavior and the treatment of documents without a vehicle.
