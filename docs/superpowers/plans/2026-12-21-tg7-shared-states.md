# TG-7 · State illustration contrast

Limit the change to the two shared UI state presentations. Test icon foreground over both translucent layers on the six v2 surfaces. Cover forced dark on a light system and inherited color schemes. Check body and heading contrast as well as the existing retry behavior. Leave screen flows and data services untouched. Compare pre-change and post-change ratios, run UI type checking, component lint, i18n and the PR gate. Physical checks remain separate.

## Scope and checks

Change only the shared icon tones and forced-dark text on EmptyState and ErrorState. Keep normal text styles, both rings, button behavior and layout. No changes to the Blog, wallet, notification or support consumers.

Use the new stateContrast.screen test alone on the original components to reproduce the six failures. It renders the real UI components and resolves NativeWind classes over three backgrounds in each theme. The icon stub retains color but does not measure rasterization. The six cases also cover forced dark while the system remains light.

```sh
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 stateContrast.screen sharedEmptyState.screen statusBadgeContrast.screen profileErrorNavigation.screen)
```

Check both themes at 360 dp on Android and on iPhone, including large text and retry behavior. Capture an empty list and a recoverable error. These remain device checks.
