# TG-183 and TG-184 · Validate a rider dispute before uploading evidence

## Investigation plan

The [TG-13 probes](2026-12-18-tg13-rider-report-forms.md) isolated the
Spanish fallback and a successful simulated upload. Here the upload
dependency is unavailable while the description is invalid. Check which
error wins, whether the draft and evidence stay accessible and whether
one corrected submit carries the trimmed description and selected photo.
Exercise both ends in Spanish, English and Portuguese. Preserve the
current redesigned form and its controls. No legacy screen or layout
change is proposed.

## Findings on 757db753

The six probes below exercise a mounted form, a synthetic picker and a
stubbed upload. There is no file transfer. The five existing cases in
the same file pass. The six added cases fail on this sequence.

| Step | All three languages, trimmed lengths 9 and 2,001 |
| --- | --- |
| Invalid text, transfer offline | The upload is attempted once. Its error obscures the length issue. The photo and draft remain. |
| Same invalid text after transfer recovery | A second upload runs before the length error. All six messages are Spanish, including the four English and Portuguese cases. Neither invalid attempt inserts a dispute. |
| Correct to exactly 10 or 2,000 characters | A third upload and one simulated insert. The request has the trimmed description and the selected evidence URL. |

The issue spans two boundaries. The rider form invokes
`uploadDisputeEvidence` before `disputeService.createDispute` validates the
payload. The schema contains Spanish messages and the screen uses the
generic error formatter. A user can therefore receive different advice
for the same invalid text depending on the transfer state.

## Proposed change after independent approval

1. Keep the redesigned form, existing photo preview and selection behavior
   in `apps/client/app/ride/dispute/[rideId].tsx`. Preserve the disabled
   state for missing reason, blank text and pending submission. Trim once
   and validate the exact value to be sent before any transfer or
   submission state change.
2. Share the two limits with `createDisputeSchema` in
   `packages/api/src/schemas.ts`. Keep full service validation of the
   final payload including participant, ride, reason and URLs. Do not
   weaken the authorization or upload boundaries. Verify imports do not
   add a dependency cycle or move a server-only module into the bundle.
3. Use stable length error identifiers and localized explanations in
   `packages/i18n/src/locales/{es,en,pt}/rider.json`. Include the relevant
   limit. Avoid matching translated strings in application code. Keep
   actual picker, upload or service errors separate. Reuse the current
   feedback pattern. An invalid submission must keep the draft, reason and
   photos editable without attempting an upload.
4. Promote these probes after implementing the fix. Assert exact localized
   text with both limits, leading and trailing spaces, blank input, and
   correction with the same photo. Add a valid-length transfer failure,
   selection changes before retry, prevention of repeated taps and a
   successful retry with a single insert. Keep the existing service
   validation and upload helper tests. Do not claim storage cleanup or
   deduplication from a mock.
5. On Android and iOS with approved test fixtures, verify each language,
   correction with the keyboard open, focus after the alert, retained
   evidence, failed transfer recovery and exactly one accepted submission.

## Plan review

Work ID `tg184-dispute-validation-plan`. The rider route and imported
dispute service require access, dispatch and money review. The helper
also imports the storage uploader. The independent runner is unavailable.
Only the reproduction and plan are included. No change to the schema,
screen, upload or service has been made.

## Verification commands for the reviewer

In a disposable checkout with dependencies installed, copy
`apps/client/src/screens/__tests__/riderReportForms.screen.test.tsx`
to `tg184Validation.screen.test.tsx` in the same directory. Append the
following block to the copy. Do not include the failing probes in the
standard suite before the fix.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 riderReportForms disputePhoto disputeEvidence
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 tg184Validation --reporter=verbose
```

```tsx
for (const language of ['es', 'en', 'pt']) {
  it.each([[9, 10], [2001, 2000]])('checks %i characters before unavailable evidence in ' + language, async (size, limit) => {
    const { i18n } = await import('@tricigo/i18n');
    const picker = await import('expo-image-picker');
    const evidence = await import('@/lib/disputeEvidence');
    const upload = vi.spyOn(evidence, 'uploadDisputeEvidence').mockRejectedValue(new Error('Synthetic transfer failure'));
    try {
      await i18n.changeLanguage(language);
      const text = (key: string) => String(i18n.t('dispute.' + key, { ns: 'rider' }));
      backend.onPath(dispute.path, () => json({ id: 'report-1' }, { status: 201 }));
      setSearchParams({ rideId });
      await renderScreen(DisputeForm);
      await press(await waitFor(() => getByText(text('reason_wrong_route'))));
      const field = getField(text('description_placeholder'));
      const draft = '  ' + 'a'.repeat(size) + '  ';
      await typeInto(field, draft);
      vi.mocked(picker.launchImageLibraryAsync).mockResolvedValueOnce({
        canceled: false, assets: [{ uri: 'file:///synthetic.jpg', width: 20, height: 20 }],
      });
      await press(getButton(text('add_photo')));
      const photos = () => queryAllButtons(String(i18n.t('delete', { ns: 'common' })));
      await waitFor(() => expect(photos()).toHaveLength(1));
      await press(getButton(text('submit')));
      const body = vi.mocked(Alert.alert).mock.calls.at(-1)?.[1];
      const attempts = upload.mock.calls.length;
      expect(field.value).toBe(draft);
      expect(photos()).toHaveLength(1);
      expect(submissions(dispute.path)).toHaveLength(0);

      upload.mockResolvedValue(['https://example.invalid/synthetic.jpg']);
      // Transfer recovers but the text is still invalid. Check the next message.
      await press(getButton(text('submit')));
      expect(submissions(dispute.path)).toHaveLength(0);
      const retryBody = vi.mocked(Alert.alert).mock.calls.at(-1)?.[1];
      const retryAttempts = upload.mock.calls.length;
      expect(field.value).toBe(draft);
      expect(photos()).toHaveLength(1);
      await typeInto(field, '  ' + 'a'.repeat(limit) + '  ');
      await press(getButton(text('submit')));
      await waitFor(() => expect(screenText()).toContain(text('submitted')));
      expect(submissions(dispute.path)).toEqual([expect.objectContaining({
        description: 'a'.repeat(limit), evidence_urls: ['https://example.invalid/synthetic.jpg'],
      })]);
      expect.soft(retryBody).toContain(String(limit));
      if (language !== 'es') {
        expect.soft(retryBody).not.toMatch(/Describe el problema|La descripción/);
      }
      expect({ body, attempts, retryAttempts, total: upload.mock.calls.length }).toEqual({
        body: expect.stringContaining(String(limit)), attempts: 0, retryAttempts: 0, total: 1,
      });
    } finally {
      upload.mockRestore();
      await i18n.changeLanguage('es');
    }
  });
}
```
