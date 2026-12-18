# TG-32 · Trusted contacts for a guest ride

1. Compare the rider guides for trusted contacts and SOS with migration
   00771 and the guest ride guard in broadcast-emergency. Confirm that
   the exception applies to the requester and this ride only.
2. Check both guides in all three languages before changing them.
   Repeat with the locale changes from #1567 in a temporary Git index.
3. Correct the three contact guides and the technical note. Keep the
   booking, notification and driver flows unchanged. Run the guide
   checker and simulated notification tests. Do not contact a person.

## Reproduction

Run from the repository root. This checks the rider guides independently
of the UI labels, so it also works without #1567. Review any future wording
changes against the actual recipient rules.

```python
from pathlib import Path
import re

base = Path('docs/help/pasajero/seguridad')
missing = []
for lang, guest, absent, negative in [
    ('es', 'otra persona', 'no viajas con ella', r'no (?:avisa|reciben)'),
    ('en', 'someone else', 'not riding along', r'does not alert|get no updates'),
    ('pt', 'outra pessoa', 'não vai junto', r'não (?:avisa|recebem)'),
]:
    for guide in ('sos', 'contactos'):
        path = base / f'{guide}.{lang}.md'
        lines = path.read_text(encoding='utf-8').splitlines()
        if not any(guest in line and absent in line and 'SOS' in line
                   and re.search(negative, line) for line in lines):
            missing.append(path)
assert not missing, missing
```

## Evidence

In temporary Git indexes based on 373eda8d, apply #1560 alone and then
repeat with #1567 at b4575ff7. At 7dde8322 the three SOS controls passed
and all three rider contact guides failed in each combination. After
the correction all six passed in both combinations. The additional
profile labels from #1567 also describe the guest exception in the
rider app and web locales.

The 15 documentation checker tests, local inventory and translation
parity passed. In the #1560 checkout, the API suites for
`broadcast-emergency` and `trusted-contact` passed 36 tests, including
the guest requester's skipped SOS. These tests use synthetic responses.
No SMS delivery, live setting or physical device was checked.
