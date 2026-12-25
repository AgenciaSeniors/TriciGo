# TG-10 | Switching from a guest request to a scheduled booking

The web booking form can now expose both controls. Guest rides must be
immediate and the contact must not follow the rider into another request.
The guest tests and the time picker tests enable these paths separately.

- Enable both switches in the existing synthetic web booking suite. Enter a
  guest contact, choose a later pickup and inspect the actual outgoing body.
- Switch back to an immediate pickup in a separate case. Verify that the
  requester is selected and that entering guest mode again starts empty.
- Demonstrate regression sensitivity in a disposable copy by removing the
  contact reset and separately allowing a guest on a scheduled ride. Run
  the clean suites, type checking, lint and parity with no real requests.

Only the test changes. SMS delivery and native-device checks stay open.
