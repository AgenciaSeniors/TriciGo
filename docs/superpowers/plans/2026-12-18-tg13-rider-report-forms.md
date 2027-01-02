# TG-13 item 7 — Rider dispute and lost-item forms

## Scope and plan

The existing client tests cover support links with both features disabled, picker failure and missing fields for lost items. This pass starts at the two enabled forms on the QA branch at `e9791c23` (master `97b084b7`). It does not exercise ratings, the ride completion screen or a live backend.

1. Render each form with synthetic route parameters and a synthetic rider. Serve the feature flags, ride participants and submission responses over the existing simulated Supabase HTTP transport. Use the actual form, schema and service code.
2. Check the selected reason or category, trimmed description, ride and participant identifiers and empty attachment lists. Keep the first submit pending to check the disabled state. Return a temporary failure, verify the original draft remains editable and retry. Check success and navigation on acknowledgment.
3. Exercise the dispute length boundaries in `packages/api/src/schemas.ts` and the active lost-item uniqueness error from migration 00041. Probe localization of validation feedback separately.
4. Demonstrate failures against deliberate regressions in a disposable copy. Run focused tests and the full client suite on the unchanged runtime, then verify types, lint and translations. Document any defect separately for review.

Both routes classify as access and dispatch. Disputes also classify as money. Imported services and upload helpers include access and money paths. The new screen test and plan classify outside sensitive areas. No service, app, native module, feature flag, account or database changes are in scope. No photos, support messages or real notifications are sent. The harness cannot establish database effects, ride state transitions, delivery to another device or native presentation.

## Replaying the findings

For each probe, start from a disposable checkout containing `apps/client/src/screens/__tests__/riderReportForms.screen.test.tsx`. Append only that probe to the file and run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 riderReportForms.screen`. The five baseline cases pass in both runs. The failing probes use the same synthetic rider, route and HTTP fixtures. No failing case is enabled in the normal suite.

## TG-183 — Dispute validation switches to Spanish

With the form in English or Portuguese, choose “Wrong route” or “Rota incorreta”. Try nine characters and 2,001 characters separately. Each attempt shows the applicable Spanish length message. The body should explain the limit in the selected language. No dispute POST occurs.

`packages/api/src/schemas.ts` lines 224–226 specify Spanish length messages. The catch in `apps/client/app/ride/dispute/[rideId].tsx` line 139 displays the resulting message through `getErrorMessage`. Translation key parity alone does not test these strings.

```tsx
for (const [text, spanish] of [
  ['123456789', 'Describe el problema con al menos 10 caracteres.'],
  ['a'.repeat(2001), 'La descripción no puede tener más de 2000 caracteres.'],
] as const) {
  it.each([
    { language: 'en', choice: 'Wrong route', placeholder: 'Explain the issue in detail...', send: 'Submit dispute' },
    { language: 'pt', choice: 'Rota incorreta', placeholder: 'Explique em detalhe o problema...', send: 'Enviar disputa' },
  ])(`does not switch to Spanish during $language validation of ${text.length} characters`, async form => {
    const { i18n } = await import('@tricigo/i18n');
    await i18n.changeLanguage(form.language);
    setSearchParams({ rideId });
    await renderScreen(DisputeForm);
    await press(await waitFor(() => getByText(form.choice)));
    await typeInto(getField(form.placeholder), text);
    await press(getButton(form.send));
    expect(submissions(dispute.path)).toHaveLength(0);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(vi.mocked(Alert.alert).mock.calls[0]?.[1]).not.toBe(spanish);
  });
}
```

All four probes failed on the Spanish alert body. Retest the exact copy for each locale and confirm that corrections to 10 and 2,000 characters are accepted.

## TG-184 — Dispute evidence upload requested before validation

Select a reason, enter nine characters and attach a synthetic photo. Submit once, correct the description to ten characters and submit again. At `apps/client/app/ride/dispute/[rideId].tsx` lines 124–130, any nonblank description can reach `uploadDisputeEvidence`. Only afterwards does `packages/api/src/services/dispute.service.ts` line 29 validate the length.

The picker is a test stub. A spy replaces the upload function with a resolved promise. The results show call order and count only. No file was sent and the probe makes no claim about stored objects or real network usage.

```tsx
it('validates a short dispute before requesting an evidence upload', async () => {
  const picker = await import('expo-image-picker');
  const evidence = await import('@/lib/disputeEvidence');
  const upload = vi.spyOn(evidence, 'uploadDisputeEvidence')
    .mockResolvedValue(['https://example.invalid/synthetic.jpg']);
  try {
    backend.onPath(dispute.path, () => json({ id: 'report-1' }, { status: 201 }));
    const field = await fill(dispute, '123456789');
    vi.mocked(picker.launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false, assets: [{ uri: 'file:///synthetic.jpg', width: 20, height: 20 }],
    });
    await press(getButton(label('dispute.add_photo')));
    await waitFor(() => expect(queryAllButtons(tr('delete'))).toHaveLength(1));
    const send = label('dispute.submit');
    await press(getButton(send));
    expect(Alert.alert).toHaveBeenCalledWith(label('common.error'), expect.stringContaining('10'));
    expect(submissions(dispute.path)).toHaveLength(0);
    const beforeCorrection = upload.mock.calls.filter(([, , uris]) => uris.length > 0).length;

    await typeInto(field, '1234567890');
    await press(getButton(send));
    await waitFor(() => expect(screenText()).toContain(label('dispute.submitted')));
    expect(submissions(dispute.path)).toEqual([
      expect.objectContaining({ evidence_urls: ['https://example.invalid/synthetic.jpg'] }),
    ]);
    expect({ beforeCorrection, total: upload.mock.calls.length }).toEqual({ beforeCorrection: 0, total: 1 });
  } finally {
    upload.mockRestore();
  }
});
```

```text
Expected { beforeCorrection: 0, total: 1 }
Received { beforeCorrection: 1, total: 2 }
```

The invalid draft generated zero dispute inserts. The corrected draft generated one with the simulated evidence URL.

### Proposal pending review

Consider sharing the trimmed-description rule with the form so it checks the limits before preparing an upload. Keep the final validation of the complete submission in the service. Map each failing limit to a localized explanation, retain the draft and selected photos, then retest both limits and confirm only one upload request for the corrected submission. Review access, dispatch and money implications before any functional change.

## Validation

- In a disposable client copy, removed trimming from both submission payloads and removed the lost-item duplicate check by error code. All five new cases failed.
- Original runtime, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 riderReportForms.screen disputePhoto.screen lostItemReport.screen`, passed all 11 tests in three files.
- Client `check-types` and repository `check:i18n` passed. Client lint reported zero errors and 63 warnings elsewhere.
- Full client suite, `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2`, passed all 1,917 tests in 193 files.
