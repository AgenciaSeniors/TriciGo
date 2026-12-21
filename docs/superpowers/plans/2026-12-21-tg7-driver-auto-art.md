# TG-7 · Driver Auto illustration

## Goal and scope

Show the same side-view Cuban classic for Auto in the driver's vehicle
picker and incoming offer as in the redesigned rider app. The selector
still resolves to the older sedan at all three densities. Existing offer
tests check the path and accessible name, so replacing the image with a
different car under the same name can pass unnoticed.

Use the three approved rider PNGs already in the repository, as local
assets in the driver bundle. The driver should not need the rider app
at runtime. Keep the map marker, Confort, bicycle, native configuration,
screen code, service choices, access, fares and ride logic unchanged.
The incoming offer's 30 dp chip is the smallest visual check here.

## Verification commands for the reviewer

From the repository root, run the following for the driver app.

```sh
cd apps/driver
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 vehicleSelectionArt offerVehicle.screen homeWorkVehicle.screen vehicles.screen
../../node_modules/.bin/tsc --noEmit
```

Prove the mismatch with the new parity test before copying any artwork.
Check all three densities afterwards, including the intrinsic size.
Use offline comparisons against light and dark backgrounds at 360 dp.
Confirm that Auto is distinct from Confort, that the bicycle still has
its own picture and that unknown services do not borrow another image.
Verify the picker and offer on a device separately before final sign-off.

## Evidence

All three comparisons failed on `757db753`. After syncing the driver's
three PNGs from the rider app, all 93 checks in nine suites passed.
These include the offer card with Confort, bicycle and unknown services,
and the home work vehicle. The test reads both apps' PNGs at test time
only. A future intentional art change should update both bundles together.

[Before and after, with Confort as a control](../../qa/2026-12-21-tg7-driver-auto.png)

The image is an offline Chromium specimen at 360 CSS pixels. It compares
the actual PNGs at the picker (72 × 72), profile list (56 × 44) and
offer chip (30 × 30) sizes with contain scaling. Both backgrounds use
Midnight Ember surface colors. Each density loaded all 18 samples without
horizontal overflow. The specimen tests the artwork independently of
which theme a particular screen uses. Native checks remain pending.
