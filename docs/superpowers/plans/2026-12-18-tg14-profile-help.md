# TG-14 · Profile Help questions and contact link

## Scope

Retest the signed-in Help screen at `/profile/help` after the FAQ search
parity work (TG-18 item 10). A sighted reader sees a rotated chevron,
but the button does not expose whether its answer is open. Check that
large text leaves questions and the support email usable.

Keep the existing session check, question copy, approved cancellation
answer, search matching and email destination. Leave the public support
route, saved locations, header and shared styles untouched. The page
and its screen test do not map to a review area. The imported API client
maps to access and stays unchanged.

## Steps

1. Use the existing synthetic session and real Help component to check
   the initial state, opening one answer, switching to another, closing
   it, and clearing the state when a query changes. Run the same cases
   before and after the correction.
2. In offline Chromium, use the web stylesheet, local font and locale
   dictionaries. Measure each question, its chevron, open answers and
   the support address at normal and enlarged text sizes. Record the
   accessible state and keyboard behavior.
3. Expose the state from the same variable that controls visibility.
   If overflow is confirmed, bound spacing and allow long words to wrap.
   Verify all questions in Spanish, English and Portuguese and run
   focused tests, types, lint and translation checks. Browser fixtures
   do not replace an assistive technology or real device pass.

## Results on 2026-12-18 at 16:32 UTC

Web 0.0.1, base `373eda8d`, Linux, Chromium 156.0.8078.79. The local
fixture mounted the page in isolation with a signed-in session stub,
a plain anchor for Next Link, repository locale strings and local
Montserrat. It used the web stylesheet and waited for fonts and finite
transitions. Network access was disabled.

### [TG-248](https://edua56621636.atlassian.net/browse/TG-248) · Medium

Focus the first question in Profile → Help and use Enter, then Space.
The chevron moved in the original version but the browser exposed the
same button state both times, including a decorative image. The new
button references a panel that stays mounted. It takes its expanded
state from the same index as panel visibility. Filtering closes it.

| Spanish button in the accessibility tree | Base | Local correction |
|---|---|---|
| After Enter | button "¿Cómo pido un viaje?" with an image | button "¿Cómo pido un viaje?" [expanded] |
| After Space | button "¿Cómo pido un viaje?" with an image | button "¿Cómo pido un viaje?" |

The same keyboard check passed in all six language and theme pairs.
[Open answer before](../../qa/tg14/profile-help/before-question-light.png)
and [after](../../qa/tg14/profile-help/after-question-light.png).

### [TG-249](https://edua56621636.atlassian.net/browse/TG-249) · Low

Scroll to contact support at 360 × 780 with a 32 px root font. On
the base branch the page extended to 488 px and cut off the address.
The contact card and link now limit horizontal padding. The address can
break immediately after @. Its text and mailto target remain intact.

| Theme at 360 × 780 | Base | Local correction |
|---|---|---|
| Light | [Clipped](../../qa/tg14/profile-help/before-mail-light.png) | [Wrapped](../../qa/tg14/profile-help/after-mail-light.png) |
| Dark | [Clipped](../../qa/tg14/profile-help/before-mail-dark.png) | [Wrapped](../../qa/tg14/profile-help/after-mail-dark.png) |

### Coverage

Widths of 320, 360 and 1366 px × root sizes of 16, 24 and 32 px ×
light and dark themes × Spanish, English and Portuguese gave 54 views
per version. Each view opened all seven answers in sequence.

| Observation | Base | Local correction |
|---|---:|---:|
| Document wider than viewport | 24/54 | 0/54 |
| Address text outside viewport or card | 18/54 | 0/54 |
| Question or answer overflow | 0/54 | 0/54 |
| Exactly one expanded button with matching answer ID when open | 0/378 | 378/378 |

Three new tests failed on the base and all four existing Help tests
passed. With the correction, the four related suites passed (45 tests).
The targeted ESLint check, web TypeScript check and translation parity
check passed. The fixture covers neither a deployed Next.js build nor
a physical device. Repeat with a screen reader on a QA device.

## TG-249 · Translation scan follow-up

CI on 9afb0b54 and a local rerun of untranslatedText plus helpFaq
reported one failure and eight passing tests. The scanner sees two JSX
nodes around the break and requires exact per-file matches. Replace the
obsolete whole-address allowance with just those two tokens in this page.
Keep the DOM assertions for the full address, mail target and break.
Do not change the scanner, page or translations. Repeat both tests
and the full web suite.

The pair passed 9/9 after the change. The full branch web suite passed
1,456 tests in 129 files. A combined checkout on e5447bdb including the
other web changes passed 32 tests in six files, including the translation
scan. Web type checking and focused lint passed. No runtime change.
