# Signed-out desktop checks (TG-14)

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
```

Set `WEB_QA_PORT` if the local server uses another port. Add
`--grep 'system dark, saved light'` to repeat one preference pair.
Use `--browser=chromium` with the corresponding Playwright browser for a second engine.
Keep screenshots from failed checks under `test-results/` out of Git.

## Reading a run

The 21 entry points each get four fresh contexts at 1366 × 850. Each system
preference runs alone and with the opposite saved preference. The test checks
the resolved theme, heading, title, canonical on public pages, footer alignment,
width and uncaught page errors. It also follows the first article, checks that
support offers contact and FAQ access without a session, and verifies that
booking and business registration retain the destination at sign-in.

If the blog has no link, verify the published list separately. If the legal
document is absent from the response, check the build's CMS connectivity.
A successful client retry can hide a missing server document. Compare a fresh
build with reachable data before attributing either result to rendering.

Record the commit, browser version, data source, failed route and preference
pair in TG-14. Identify local fixtures explicitly. This pass does not exercise
authenticated flows, submit forms, check every network response or measure
performance. Device and production rounds remain in the release plan.
