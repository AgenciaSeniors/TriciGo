# TG-315 — Identifying cargo dimensions without changing their visible layout

Status: investigation and proposed acceptance criteria only. The driver
service puts both routes in access, dispatch and money review. Obtain
opposite-model plan review before production code changes.

1. Trace each dimension from the form inputs to the shared Input and the
   driver catalog. Compare the three units and field names across locales.
2. Reproduce empty and populated cases with synthetic forms outside this
   branch. Check both a positive control with an existing label and the
   six fields with abbreviated placeholders. Record what the props prove.
3. Specify the smallest fix and a device protocol for TalkBack and VoiceOver,
   preserving the visual layout, units, validation and input order.

## Evidence from d9899c48

The linked label from #1670 helps when Input receives a label. In
packages/ui/src/Input.tsx the text node and accessibilityLabelledBy
depend on that prop. Without it, accessibilityLabel falls back to
the placeholder unless the caller supplies a separate name.

Both apps/driver/app/onboarding/vehicle-info.tsx (the row after the
weight field) and apps/driver/app/profile/cargo-settings.tsx (the row
below the optional dimensions heading) pass just a placeholder for
each dimension. The group heading cannot identify an individual axis.

| Driver locale | Length | Width | Height |
| --- | --- | --- | --- |
| es | L (cm) | A (cm) | H (cm) |
| en | L (cm) | W (cm) | H (cm) |
| pt | C (cm) | L (cm) | A (cm) |

These are actual accessible labels in the screen harness. For example,
L refers to length in Spanish but width in Portuguese. Do not derive a
name from the letter. Use the bound field and its localized meaning.

### Reproduce without writing data

- In an isolated screen test, follow bicycleSignup.screen.test.tsx through
  choosing a bicycle. As a positive control, resolve the weight input's
  aria-labelledby ID to the localized weight caption.
- Separately render CargoSettingsScreen with a synthetic driver and a
  fake active bicycle response to the vehicles read. Do not submit.
- In each locale get the three fields by their localized placeholders.
  Resolve each linked text node using the same helper as
  inputAccessibleName.screen.test.tsx. If absent, inspect aria-label.
  Check values independently before and after typing 42, 41 and 40
  respectively. Expect the accessible name to differ from the abbreviation.
- All six route and locale combinations failed. In all 36 observations
  the value was correct, the linked name was absent and aria-label was
  the abbreviation. The weight control on signup passed. All 31 existing
  cases in inputAccessibleName, bicycleSignup and onboardingForm passed.
  This does not measure speech or prove the sound of a device error.

## Next change after review

Give each dimension a distinct localized full name including centimetres.
Keep the existing short visible placeholders, numeric inputs, order,
values and save payload. Prototype Android name association separately.
A longer accessibilityLabel alone may still lose to the value on TalkBack,
as observed in TG-315. Require a stable link to a localized label that
remains available to Android accessibility without changing the visible
layout. Confirm there is no extra focus stop. Do not rely on an optional
spoken hint or point all three fields at the same group title.

Run the matrix again with exact, full names. On Android with TalkBack and
iPhone with VoiceOver, move from weight through the three fields in order,
type distinct dimensions, leave and revisit each field, and check the
names, units and values with hints disabled. Repeat after changing language.
Compare the layout with large text on a narrow device. Keep sign-in and
other unlabeled fields as separate parts of TG-315. No implementation or
device verdict is included here.
