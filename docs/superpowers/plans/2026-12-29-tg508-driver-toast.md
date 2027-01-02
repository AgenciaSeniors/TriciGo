# TG-508 · Keep Back usable when switching sign-in methods

## Reproduce before changing access code

Use the [TG-12 preflight](../../qa/bugs-rondas.md#driver-sign-in-preflight-tg-508)
on master 21da320ab. Run with synthetic inputs and disconnected services.
In the driver app, enter 1234567 and tap “Enviar código”. With “Número de
teléfono inválido” visible, choose “Continuar con mi correo”.

On Linux Chromium with touch emulation, sample the center of “Volver”
420 ms after it appears. In all three viewports the phone error covered
that point. The tap left the route at email-login. After another 2.7 s,
the same tap returned to login. No code or email was requested.

| Viewport | First tap | Later tap |
| --- | --- | --- |
| 320 × 640 | Blocked | Returned |
| 360 × 800 | [Blocked](../../qa/driver-round/tg508-early.png) | [Returned](../../qa/driver-round/tg508-late.png) |
| 412 × 915 | Blocked | Returned |

Both screenshots show the target immediately before the respective tap.

## Proposed fix pending cross-review

1. Check for changes to driver sign-in, including PR #1289. Review the
   access plan before editing the routes or the shared notification system.
2. Add a failing test for immediate navigation after invalid input. Keep
   the validation message visible while the user stays on phone sign-in.
3. Scope this validation feedback to the phone form, or clear only the
   matching message when switching methods. The toast host lives above
   the route in the driver root layout. A global reset could erase a new
   error. Check a late callback and an unrelated notification as well.
4. Require the first tap to return to login at each size, including with
   the keyboard open. Check invalid email feedback, unchanged normal
   navigation and zero authentication writes for invalid inputs.
5. Repeat on the native Android and iOS clients. Record build, OS, keyboard
   state and evidence separately. Leave the release checklist pending.
