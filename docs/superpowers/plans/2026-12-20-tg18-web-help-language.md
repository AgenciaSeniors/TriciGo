# TG-18 · Keep the selected FAQ through language restoration

The web renders Spanish first and restores a saved language after mount.
A slow download can finish after a person has filtered Help and opened an
answer. The mobile app remembers the question by key. The web remembers
a position in a filtered list. A translation can change that position.

1. Sign in with the screen test fixture. Search for `can` and expand
   cancellation in Spanish. Apply English without unmounting. Expect the
   same question to stay expanded and the payment question to stay closed.
   Search for `pago` in Spanish in a second case. When Portuguese hides the
   selected question, no other answer should open.
2. Only change FAQ disclosure identity and filtering in the web component.
   Preserve the search field, clearing behavior, labels, answer content and
   ARIA relationships. Leave the session, translations, language restore,
   mobile screens, services and the separate currency copy PR untouched.
3. Repeat the screen tests with each translation, verify both changes to
   the Help file together and run language, type, lint and PR checks.

## Results for [TG-431](https://edua56621636.atlassian.net/browse/TG-431)

| Query | Selection in Spanish | After language restoration on 757db753 | With the change |
| --- | --- | --- | --- |
| can | Cancel a ride | The first English match, payment methods, opened instead | Cancellation stays open, with its English answer |
| pago | Payment methods | Only the Portuguese TriciCoin result remained and opened itself | The result stays closed until selected |

Both screen assertions failed on the base while the seven previous cases
passed. Keep the id from the fixed list before filtering. Use the filtered
position only for the last row's border. React keys, button state, panel id
and content now use the same stable id.

From the repository root, run

```sh
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 --no-cache helpFaq webI18n webLanguage hydrationLanguage untranslatedText
```

All 44 tests passed, including both new cases. They apply the language on
the mounted screen after the selection. In an isolated copy, applying the
Help page and the three languages' web and common translation patches from
[PR #1575](https://github.com/AgenciaSeniors/TriciGo/pull/1575) at f83f3dcd
also passed all 44. A separate probe in that copy called
`restoreSavedWebLanguage` with the stored preference at the same point
instead of directly applying the language. All nine Help cases passed.

The web tests used jsdom and a synthetic session. For the browser retest,
save English, delay the locale download on a fresh visit to /profile/help
and follow the first row above. Repeat in Portuguese with the second row.
Check keyboard focus, the announced expanded state and clearing the search.
The browser and physical device checks remain open.
