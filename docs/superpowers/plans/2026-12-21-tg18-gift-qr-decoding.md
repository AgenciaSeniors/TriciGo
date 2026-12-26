# TG-18 point 5 · Decode synthetic gift video in Chromium

## Scope

The gift screen tests replace the QR decoder. The unit checks validate
the parser, camera policy and binary version separately. Connect these
pieces in an offline browser check that reads an actual video frame.
The scope ends at the normalized gift code, before recipient lookup.
No account, permission prompt, backend, gift transfer or deployment.

Serve the real detector and parser modules from memory. Force the
fallback path and serve the installed reader binary locally. Draw
synthetic QRs for the rider, driver and web formats to a canvas. Feed
the canvas stream to a video element. Check both the raw payload and
the code. A non-gift QR must be decoded and rejected. Reject unexpected
network requests. A missing reader must not look like a successful run.

## Verification commands for the reviewer

With workspace dependencies and Playwright Chromium installed, run from
the root. Set `CHROMIUM_EXECUTABLE_PATH` to use a local Chromium.

```sh
node --test scripts/qa/gift-qr-browser.test.mjs
cd apps/web
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 giftQrScanner giftScan.screen
```

In a throwaway copy disable the detector fallback and verify the new
check fails, then repeat with the original files. Also check a parser
that stops recognizing a driver QR. Run the real app on iPhone Safari
and Android Chrome separately with a QA account and camera. This
harness does not test the Next build, real camera, native decoder or
phone permissions.

## Results

The isolated copy failed to load the local reader when its fallback was
disabled. Replacing the driver scheme in a separate parser copy made
only the driver fixture return null instead of the expected gift code.
The unmodified reader passed four consecutive runs with all four inputs.
The existing scanner unit and screen checks passed 53 tests in two files.
No production code or dependencies changed.
