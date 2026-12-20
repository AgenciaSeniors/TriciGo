# TG-436 — rider listing for Google Play

## Plan

1. Measure both checked-in rider listings before and after editing. Check
   the store name, short description and full description independently.
2. Describe the fare as an estimate and use the coverage decision in
   [TG-124](../../../apps/web/src/lib/coverageClaim.ts). Keep the
   prepayment explanation from TG-119. Do not promise an exact arrival,
   immediate acceptance, the lowest fare or an all-electric fleet.
3. Preserve the app names, contact and policy links. Check the existing
   Spanish and English files only. No console changes, store submission,
   review notes, release notes, app versions or runtime changes.

## Verification on 757db753

The English short description was 83 characters for an 80-character field.
The Spanish text attributed fares to demand. Both listings promised a driver
in seconds. The revised copy follows the approved coverage statement and
the [service descriptions](../../../apps/web/src/lib/services-content.ts).
It describes waiting as a potential extra charge. The rider's
[recurring rides](../../../apps/client/app/profile/recurring-rides.tsx) and
[blog](../../../apps/client/app/profile/blog.tsx) appear in both languages.

| Locale | App name, max 30 | Short, max 80 | Full, max 4000 |
| --- | ---: | ---: | ---: |
| Spanish | 25 | 69 | 1303 |
| English | 21 | 71 | 1228 |

Run from the repository root. Counts use trimmed UTF-16 code units including
internal line breaks. Seven checks failed on the original pair, including the
English field length. All sixteen pass on the candidate. The claim filters
cover the specific wording found in these listings. The release owner should
read the final copy in Play Console before submitting either locale.

```sh
node <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
let failures = 0;
for (const locale of ['es', 'en']) {
  const text = fs.readFileSync('apps/client/store-metadata/' + locale + '/listing.md', 'utf8');
  const [name, short, full] = text.split(/^## .+$/m).slice(1,4).map(s => s.trim());
  console.log(locale, name.length, short.length, full.length);
  const spanish = locale === 'es';
  const checks = {
    name: name.length > 0 && name.length <= 30,
    short: short.length > 0 && short.length <= 80,
    full: full.length > 0 && full.length <= 4000,
    prepaid: full.includes('TriciCoin') && full.includes(spanish ? 'saldo prepago' : 'prepaid ride balance'),
    coverage: full.includes(spanish ? 'sobre todo en La Habana' : 'primarily in Havana'),
    estimate: full.includes(spanish ? 'estimado en CUP' : 'estimate in CUP'),
    claims: !/al mejor precio|demanda|en segundos|in seconds|exactly when|100% (verde|green)|sin emisiones|zero carbon|eléctric/i.test(text),
    links: text.includes('https://tricigo.com/privacy') && text.includes('soporte@tricigo.com'),
  };
  for (const [key, ok] of Object.entries(checks)) {
    if (!ok) { console.error(locale, key); failures++; }
  }
}
assert.equal(failures, 0);
NODE
```
