# Signed-out browser checks (TG-14)

Use a fresh local build of the web with the public Supabase settings from the
web build job. The blog needs a published post and the legal pages need CMS
content available **at build time**. No account or SMS is needed. Run from
the repository root in a separate worktree. For a standard standalone build:

```sh
pnpm exec playwright install firefox
pnpm --filter @tricigo/web build
app=apps/web
server=$(find "$app/.next/standalone" -path '*/apps/web/server.js' ! -path '*/node_modules/*' -print -quit)
test -f "$server" || exit 1
dir=$(dirname "$server")
mkdir -p "$dir/.next/static" "$dir/public"
cp -R "$app/.next/static/." "$dir/.next/static/"
cp -R "$app/public/." "$dir/public/"
HOSTNAME=127.0.0.1 PORT=3103 node "$server"
```

In another terminal at the same root:

```sh
pnpm exec playwright test scripts/qa/web-desktop.spec.mjs --browser=firefox --fully-parallel --workers=2
WEB_QA_WIDTH=360 pnpm exec playwright test scripts/qa/web-desktop.spec.mjs --browser=firefox --fully-parallel --workers=2
```

The default is 1366 × 850 CSS pixels. The second command uses 360 × 800.
The spec checks the actual inner width on every visit. Only 360 and 1366 are
supported. These runs check browser layout. Android Chrome and iPhone Safari
still need a separate pass on devices.

Set `WEB_QA_PORT` if the local server uses another port. Add
`--grep 'system dark, saved light'` to repeat one preference pair.
Use `--browser=chromium` with the corresponding Playwright browser for a second engine.
Keep screenshots from failed checks under `test-results/` out of Git.

## Reading a run

At each width, every entry point gets four fresh browser contexts. Each system
preference runs alone and with the opposite saved preference. The test checks
the resolved theme, heading, title, canonical on public pages, footer alignment,
width and uncaught page errors. At 1366 all four footer sections must be on
one row. At 360 they must stack within the viewport without overlapping.
The test also follows the first article, verifies its canonical URL, checks that
support offers contact and FAQ access without a session, and verifies that
booking and business registration retain the destination at sign-in.

Each route must have its own topic in the Spanish browser title.
For example, an auto page with the home title fails even though both
titles mention cars. Signed-out redirects must use the sign-in title.
For the linked article, expect the headline followed by ` | TriciGo`
unless it already contains the brand. A wrong canonical link fails
independently of the title. When copy changes, check the actual title
against the intended topic before changing a pattern in the test.

If the blog has no link, verify the published list separately. If the legal
document is absent from the response, check the build's CMS connectivity.
A successful client retry can hide a missing server document. Compare a fresh
build with reachable data before attributing either result to rendering.

Record the commit, browser version, data source, failed route and preference
pair in TG-14. Identify local fixtures explicitly. This pass does not exercise
authenticated flows, submit forms, check every network response or measure
performance. Device and production rounds remain in the release plan.

## Mobile Lighthouse cross-check

Run Lighthouse separately from the desktop suite. Use a clean profile for each
visit, with mobile emulation at 360 × 800, scale factor 2, simulated throttling
and the performance, accessibility and SEO categories. Run three times per URL
and record the final displayed URL, warnings and medians. Use a quiet machine
for comparable timing results. Do not commit raw reports or browser profiles.

- Start at `/`, `/book` and a published `/blog/<slug>`. Confirm the response
  actually shows the article. A signed-out redirect to `/login?return=/book`
  is an entry check. Do not count that report as a booking measurement.
  Check the signed-in booking screen separately with an authorized test account.
- Check the `link-text` audit with no stored consent. The banner link should
  name the cookie policy, lead to `/cookies` and leave consent unset. Repeat
  in Spanish, English and Portuguese, with both color schemes. Confirm both
  consent choices are still visible at 360 px.
- Read `link-in-text-block` separately. It checks whether links can be
  distinguished from surrounding text. A descriptive link label alone
  cannot resolve a contrast finding.

The local run of 2026-12-18 used Lighthouse 13.9.0, Chromium 156, a local
copy of public CMS and blog responses, and blocked external hostnames.
Concurrent builds affected timings. See TG-14 for the measurements and
outstanding signed-in and device checks.

## Shared trip links without a session (TG-14 item 5)

Use a separate local build for this spec. Give the browser and the fake
REST service the **same loopback origin**. A second local port triggers
the site's connection policy before the browser can return a fixture.
The shared page does not require CMS content.

```sh
export WEB_QA_PORT=3118
export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:$WEB_QA_PORT"
export NEXT_PUBLIC_SUPABASE_ANON_KEY=local-fixture-only
pnpm --filter @tricigo/web build
```

Copy static files as above and start the standalone server with
`HOSTNAME=127.0.0.1 PORT="$WEB_QA_PORT" node "$server"`. Keep that port free
of any other service. In a second terminal run the following from the root.
If using another port, set WEB_QA_PORT in both terminals before building.

```sh
pnpm exec playwright test scripts/qa/web-shared-trip.spec.mjs --browser=chromium --fully-parallel --workers=3
pnpm exec playwright test scripts/qa/web-shared-trip.spec.mjs --browser=firefox --fully-parallel --workers=3
```

Each browser runs 64 cases. The spec uses an invented link, a new
signed-out context per visit and intercepted REST responses. External
browser requests are blocked. Check the unavailable message, completed
ride, cancellation via the old ride URL, disputed ride and completed
delivery via the old delivery URL. Both old paths should land on the
shared tracking page. The Spanish message, return link, resolved theme
and absence of horizontal overflow are checked at both widths.

For the delivery with a late photo, the first read has no image and the next
returns HTTP 503. The retry must show the local 640 × 480 image. Verify
the accessible name, source and natural width. For canceled and disputed
deliveries, even a response containing a photo URL must leave the ended
view without an image or a request for it.

In a disposable copy, replace the SVG response body with invalid text.
The late-photo case should fail on natural width even if the browser
shows a placeholder. Adding an image inside the ended panel for canceled
and disputed deliveries should fail both cases.

For another negative control, swap the empty and populated
ride responses and give the unavailable case a completed ride. Expect all
eight cases selected by `--grep '360px light, saved none'` to fail. Restore
the normal responses before the full run.

This covers the page after the server has chosen a response. Live tracking,
link lifetime, real photo storage, SMS and physical devices remain separate
checks. A simulated empty response does not measure the expiry time.

## Keyboard focus and anchors

`scripts/qa/web-focus.spec.mjs` walks every public page with Tab and with
Shift+Tab and checks that the sticky header, the cookie notice and the edges
of the window leave the focused control and its outline in view. It runs at
360, 768 and 1366 px, with the text at 100 % and 200 %, the notice answered
and open, and forced colours. It also follows the anchors at 16, 24 and 32 px
text and goes offline with a control focused. Against the same local server:

```sh
WEB_QA_PORT=3103 pnpm exec playwright test scripts/qa/web-focus.spec.mjs --fully-parallel --workers=4
```

`WEB_QA_PATHS=/blog/<slug>,/contact` walks other pages and
`--grep 'text at 200 %'` one state. `CHROMIUM_EXECUTABLE_PATH` uses an
installed Chromium. External requests are blocked. The whole run takes about
fifteen minutes on four cores.
