#!/usr/bin/env bash
# Proves the gitleaks binary and its configuration work before the real scan: a planted token must
# be found, and the public values of the allowlist must not be.
#   scripts/ci/gitleaks-selftest.sh <path-to-gitleaks> [<path-to-.gitleaks.toml>]
# The config defaults to ./.gitleaks.toml; CI passes master's copy.
set -eu
gl="$1"
cfg="${2:-$(pwd)/.gitleaks.toml}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# probe NAME CONTENT -> prints the exit code of gitleaks on a one-commit repository holding CONTENT
probe() {
  local dir="$work/$1"
  mkdir -p "$dir"
  git -C "$dir" init -q
  printf '%s\n' "$2" > "$dir/value.txt"
  git -C "$dir" add value.txt
  git -C "$dir" -c user.email=t@t -c user.name=t commit -q -m probe
  set +e
  "$gl" git "$dir" --config "$cfg" --no-banner --redact --exit-code 1 > "$work/$1.log" 2>&1
  local code=$?
  set -e
  echo "$code"
}

# Built at run time, so this file holds no token.
planted="ghp_$(openssl rand -hex 18)"
found=$(probe planted "GITHUB_TOKEN=$planted")
public=$(probe public "EXPO_PUBLIC_SUPABASE_ANON_KEY: sb_publishable_hSzDS_2ivar8CGqUm-yd3w_-65h1Zsc
EXPO_PUBLIC_MAPBOX_TOKEN: pk.eyJ1IjoidHJpY2lnbyIsImEiOiJjbW1wbmlnemIwczI4MnNvcmdremJwaTRzIn0._lAOaQ1Eg9LfszmlcZ5GQg")

status=0
if [ "$found" != 1 ]; then echo "::error::gitleaks did not find a planted GitHub token (exit $found)"; cat "$work/planted.log"; status=1; fi
if [ "$public" != 0 ]; then echo "::error::gitleaks flagged an allowlisted public value (exit $public)"; cat "$work/public.log"; status=1; fi
if [ "$status" = 0 ]; then echo "gitleaks self-test: the planted token is found, the public values pass."; fi
exit "$status"
