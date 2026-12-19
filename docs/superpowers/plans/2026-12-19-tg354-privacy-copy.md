# TG-354 · Ride photos in the privacy notice

**Editorial draft for review only.** The proposed wording describes a
future policy. Do not publish it while photo removal is unimplemented.
No change to the current privacy notice or any stored file is included.

## Review plan

1. Trace the three photo categories from the application forms to the
   references in [the TG-128 inventory](../../qa/tg128-retention-sweep.md).
   Keep the engineering design in [PR #1798](https://github.com/AgenciaSeniors/TriciGo/pull/1798).
2. Check the existing retention paragraph in all three web locales
   against [Eduardo's decision](https://edua56621636.atlassian.net/browse/TG-354?focusedCommentId=13101).
   Verify the content selection on web, rider and driver.
3. Prepare a standalone addition to the retention section in each
   language. Check the time period, both independent exceptions and
   scope in every version. Verify the original paragraphs stay intact.
4. Leave the wording and publication timing for review. Require a
   separate implementation, rehearsal and release decision before use.

## Proposed additional paragraph

Place this after the existing data retention paragraph. Keep the current
wording on account deletion, ride history, addresses, notes and accounting
records. These are alternatives by language for the same paragraph.

### ES

Guardamos durante dos años las fotos de la recogida y la entrega de paquetes,
las que aporte cualquiera de las partes en una disputa y las de objetos
perdidos. Pasado ese plazo, eliminamos cada foto salvo si hay un caso abierto
relacionado con ella o si la ley exige conservarla. En esos casos, la guardamos
mientras se mantenga al menos uno de esos motivos.

### EN

We keep photos of parcel pickup and delivery, photos submitted by either
party in a dispute and photos of lost items for two years. At the end of
that period, we delete each photo unless it relates to an open case or the
law requires us to keep it. We retain it while either reason still applies.

### PT

Guardamos por dois anos as fotos da coleta e da entrega de pacotes, as que
qualquer uma das partes apresentar em uma disputa e as de objetos perdidos.
Ao fim desse prazo, excluímos cada foto, exceto se houver um caso em aberto
relacionado a ela ou se a lei exigir que seja mantida. Nesses casos, guardamos
a foto enquanto pelo menos um desses motivos continuar válido.

## Scope checks at 0fd088a5

| Proposed scope | Evidence in the repository |
| --- | --- |
| Parcel pickup and delivery | The driver app's `DeliveryPhotoSheet` passes the phase to `deliveryService.uploadDeliveryPhoto`. The inventory lists `pickup_photo_url` and `delivery_photo_url`. |
| Either party in a dispute | `packages/api/src/services/dispute.service.ts` records both `evidence_urls` and `respondent_evidence_urls`. The wording covers photos only. |
| Lost items | `lost-item.service.ts` accepts `photo_urls`. The rider and web report forms currently supply empty arrays. The paragraph covers any such photos already held without promising an upload feature. |

The addition excludes profile images, identity documents and unrelated
incident evidence. Account deletion is a separate flow. Check the distinction
between uploaded documents and ride photos with the policy reviewer.

## Where the text would appear

- Web `/privacy` uses `getCmsContentServer` and `useLegalCmsContent`.
  `PrivacyContent.tsx` prefers a usable CMS body. Its built-in
  `privacy.retention_text` comes from the ES, EN or PT `web.json` file.
- Both `app/profile/privacy.tsx` routes use the CMS slug `privacy` via
  `LegalDocument` or `DriverLegalDocument`. Both readers use the web
  privacy URL as a fallback.
- The CMS service exposes `body_es` and `body_en`. A Portuguese reader
  normally gets Spanish when both are present. English is the alternative
  for a blank Spanish body. Keep Portuguese for the web fallback. Updating
  only a locale file would leave the CMS version unchanged.

## Before any publication

Confirm how the two years are measured, including the starting event
and leap years. The related text sweep uses ride creation and 730 days.
That alone cannot establish the photo rule. Test a photo with both holds
and release just one. It must remain protected. If both expire early,
the original two-year period still applies. Verify the approved text
against the actual retention behavior before releasing it in any channel.

## Local editorial checks

With a temporary copy of the web privacy tests, append the proposed text
to synthetic Spanish and English CMS bodies. Verify that ES, EN and PT
readers see ES, EN and ES respectively, and a blank Spanish body gives
the PT reader English. With the CMS absent, add each candidate only to
the in-memory translation store. Expect that language's original paragraph
and its addition. All seven checks passed locally. These checks cover web
rendering only. They supply no evidence of file removal, publication or
behavior on a physical device.
