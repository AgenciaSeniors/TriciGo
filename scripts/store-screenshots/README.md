# Store pictures

The screenshots of the App Store and Google Play, made from the code of the apps.

The app is compiled for the browser as if it were a phone (`metro.config.js` swaps what a browser lacks for the
pieces in `phone/`), it talks to a server that invents its answers (`server.mjs`: invented people and trips, the
real fares of Havana) and each screen is photographed and put in its sheet. Nothing reaches production; maps and
routes come from Mapbox with the token of the app's own `.env`.

```bash
node scripts/store-screenshots/build.mjs client <built>                            # about 40 s with the cache warm
node scripts/store-screenshots/shoot.mjs client <built> <screens> --phone=ios      # or android; --only=home --show
node scripts/store-screenshots/compose.mjs client <screens> <out> --phone=ios      # 1284x2778; android, 1080x1920
```

- `scenes.mjs`: what each screen needs and what is touched to get there.
- `sheets.mjs`: the order of the sheets and their words. Eduardo approves every change of words.
- `--show` prints the text of the screen, its errors and what the server had no answer for.
- No telephone numbers in the pictures: any Cuban number may be somebody's.
