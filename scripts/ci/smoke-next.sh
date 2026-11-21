#!/usr/bin/env bash
# Starts the standalone server that `next build` left for one app and requests a few routes, each
# with the status it must answer. It also requests one JavaScript file that the first 200 page
# links to, so the static files are served too.
#   scripts/ci/smoke-next.sh <web|admin> <port> <path=status>...
# Run from the repository root after `next build`. .github/workflows/build.yml takes this file from
# master, so a PR cannot loosen the check it is judged by. Prints the server log when something fails.
set -euo pipefail
if [ "$#" -lt 3 ]; then
  echo "::error::usage: smoke-next.sh <web|admin> <port> <path=status>... (at least one route)"
  exit 1
fi
app="$1"
port="$2"
shift 2
for spec in "$@"; do
  if ! [[ "$spec" =~ ^/[^=]*=[0-9]{3}$ ]]; then
    echo "::error::bad route '$spec': expected /path=status, such as /login=200"
    exit 1
  fi
done

src="apps/$app"
# In CI the server is at .next/standalone/apps/<app>/server.js. Next places it relative to the
# workspace root it infers, so a checkout nested inside another one with its own lockfile (a
# worktree) puts it deeper.
mapfile -t servers < <(find "$src/.next/standalone" -path "*/apps/$app/server.js" -not -path "*/node_modules/*" 2>/dev/null)
if [ "${#servers[@]}" != 1 ]; then
  echo "::error::expected one standalone server for $app under $src/.next/standalone, found ${#servers[@]}: the build did not produce it."
  exit 1
fi
dir=$(dirname "${servers[0]}")

# The deploy copies the static files and public/ next to server.js the same way.
mkdir -p "$dir/.next/static"
cp -r "$src/.next/static/." "$dir/.next/static/"
if [ -d "$src/public" ]; then
  mkdir -p "$dir/public"
  cp -r "$src/public/." "$dir/public/"
fi

base="http://127.0.0.1:$port"
# Something already answering on the port would answer for this build.
if curl -s -o /dev/null --max-time 2 "$base/"; then
  echo "::error::port $port already answers before the $app server starts."
  exit 1
fi

log="${RUNNER_TEMP:-/tmp}/$app-server.log"
PORT="$port" HOSTNAME=127.0.0.1 NODE_ENV=production node "$dir/server.js" > "$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT

print_log() {
  echo "--- $app server log ---"
  tail -60 "$log"
}

up=0
deadline=$((SECONDS + 60))
while [ "$SECONDS" -lt "$deadline" ]; do
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  if curl -s -o /dev/null --max-time 5 "$base/"; then
    up=1
    break
  fi
  sleep 1
done
if [ "$up" != 1 ]; then
  echo "::error::the $app server did not answer on port $port within 60 s, or it exited."
  print_log
  exit 1
fi

failed=0
first_page=""
for spec in "$@"; do
  path="${spec%=*}"
  want="${spec##*=}"
  got=$(curl -s -o /dev/null --max-time 30 -w '%{http_code}' "$base$path" || true)
  if [ "$got" = "$want" ]; then
    echo "ok    $app $path $got"
  else
    echo "::error::$app $path answered $got, expected $want"
    failed=1
  fi
  if [ -z "$first_page" ] && [ "$want" = 200 ]; then first_page="$path"; fi
done

if [ -n "$first_page" ]; then
  html="${RUNNER_TEMP:-/tmp}/$app-page.html"
  rm -f "$html"
  curl -s --max-time 30 -o "$html" "$base$first_page" || true
  asset=$(grep -o '/_next/static/[^"]*\.js' "$html" 2>/dev/null | head -1 || true)
  if [ -z "$asset" ]; then
    echo "::error::$app $first_page links no /_next/static/ script."
    failed=1
  else
    got=$(curl -s -g -o /dev/null --max-time 30 -w '%{http_code}' "$base$asset" || true)
    if [ "$got" = 200 ]; then
      echo "ok    $app $asset $got"
    else
      echo "::error::$app $asset (linked from $first_page) answered $got, expected 200"
      failed=1
    fi
  fi
fi

if ! kill -0 "$pid" 2>/dev/null; then
  echo "::error::the $app server exited while it was being checked."
  failed=1
fi
if [ "$failed" != 0 ]; then print_log; fi
exit "$failed"
