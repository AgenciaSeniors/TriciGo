#!/usr/bin/env bash
# Starts the standalone server that `next build` left for one app and requests a few routes, each
# with the status it must answer.
#   scripts/ci/smoke-next.sh <web|admin> <port> <path=status>...
# Run from the repository root after `next build`. .github/workflows/build.yml takes this file from
# master, so a PR cannot loosen the check it is judged by. Prints the server log when something fails.
set -euo pipefail
app="$1"
port="$2"
shift 2
src="apps/$app"
# In CI the server is at .next/standalone/apps/<app>/server.js. Next places it relative to the
# workspace root it infers, so a checkout nested under another one (a worktree) puts it deeper.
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

log="${RUNNER_TEMP:-/tmp}/$app-server.log"
PORT="$port" HOSTNAME=127.0.0.1 NODE_ENV=production node "$dir/server.js" > "$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT

up=0
for _ in $(seq 1 60); do
  if curl -s -o /dev/null --max-time 5 "http://127.0.0.1:$port/"; then
    up=1
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 1
done
if [ "$up" != 1 ]; then
  echo "::error::the $app server did not answer on port $port within 60 s."
  echo "--- $app server log ---"
  tail -60 "$log"
  exit 1
fi

failed=0
for spec in "$@"; do
  path="${spec%=*}"
  want="${spec##*=}"
  got=$(curl -s -o /dev/null --max-time 30 -w '%{http_code}' "http://127.0.0.1:$port$path" || true)
  if [ "$got" = "$want" ]; then
    echo "ok    $app $path $got"
  else
    echo "::error::$app $path answered $got, expected $want"
    failed=1
  fi
done
if [ "$failed" != 0 ]; then
  echo "--- $app server log ---"
  tail -60 "$log"
fi
exit "$failed"
