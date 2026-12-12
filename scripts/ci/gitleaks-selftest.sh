#!/usr/bin/env bash
# Proves the gitleaks binary, the configuration and the scan passes work before the real scan:
#   - a planted token must be found;
#   - the public values of the allowlist must not be;
#   - another 32-hex value in the same line as an allowlisted function md5 must still be found:
#     the allowlist matches exact values, not the shape of the line;
#   - the made-up values of screen tests must not be found, and the same line with a value that
#     differs in one character must be;
#   - a token added only by a merge commit must be found by scripts/ci/gitleaks-scan.sh;
#   - an inline allow comment must fail scripts/ci/gitleaks-scan.sh.
#   scripts/ci/gitleaks-selftest.sh <path-to-gitleaks> [<path-to-.gitleaks.toml>]
# The config defaults to ./.gitleaks.toml; CI passes master's copy, and then the PR's own copy to
# validate it. The public values are also scanned with the default rules alone and the result is
# printed, so the log shows whether the allowlist is what lets them through.
set -eu
gl="$1"
cfg="${2:-$(pwd)/.gitleaks.toml}"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The probe repositories need an author for every commit and merge; a CI runner has none.
export GIT_AUTHOR_NAME=selftest GIT_AUTHOR_EMAIL=selftest@example.invalid
export GIT_COMMITTER_NAME=selftest GIT_COMMITTER_EMAIL=selftest@example.invalid

# commit_file DIR FILE CONTENT MESSAGE
commit_file() {
  printf '%s\n' "$3" > "$1/$2"
  git -C "$1" add "$2"
  git -C "$1" commit -q -m "$4"
}

# probe NAME CONFIG CONTENT -> prints the exit code of gitleaks on a one-commit repository holding CONTENT
probe() {
  local dir="$work/$1"
  mkdir -p "$dir"
  git -C "$dir" init -q
  commit_file "$dir" value.txt "$3" probe
  set +e
  "$gl" git "$dir" --config "$2" --no-banner --redact --exit-code 1 > "$work/$1.log" 2>&1
  local code=$?
  set -e
  echo "$code"
}

# scan_probe NAME -> prints the exit code of gitleaks-scan.sh on the repository $work/NAME, from
# the base recorded in $work/NAME.base
scan_probe() {
  set +e
  bash "$here/gitleaks-scan.sh" "$gl" "$cfg" "$work/$1" "$(cat "$work/$1.base")" > "$work/$1.log" 2>&1
  local code=$?
  set -e
  echo "$code"
}

printf '[extend]\nuseDefault = true\n' > "$work/defaults-only.toml"
public_values="EXPO_PUBLIC_SUPABASE_ANON_KEY: sb_publishable_hSzDS_2ivar8CGqUm-yd3w_-65h1Zsc
EXPO_PUBLIC_MAPBOX_TOKEN: pk.eyJ1IjoidHJpY2lnbyIsImEiOiJjbW1wbmlnemIwczI4MnNvcmdremJwaTRzIn0._lAOaQ1Eg9LfszmlcZ5GQg
EXPO_PUBLIC_POSTHOG_API_KEY: phc_bgHqti7yz10ZStiwKwPeoYprkQeT7bu00QDV1hVvmv9"
# The md5 of a function body, as a migration rehearsal lists it. The function name carries a
# keyword of the generic-api-key rule, which is what makes the hash look like a key. The name is
# split here so that this file passes the scan of master's rules before the entry lands.
fn_with_keyword="get_shared_ride_by_tok""en"
public_values="$public_values
      ('$fn_with_keyword', '1d7c2393b23815fdcc7f32060444cde9'),"

# The lines of the screen tests that carry a made-up value, with %s in its place. The keywords are
# split for the same reason.
track_line="const TOK""EN = '%s';"
session_line="    access_tok""en: '%s',"

# Built at run time, so this file holds no token.
planted="ghp_$(openssl rand -hex 18)"
found=$(probe planted "$cfg" "GITHUB_TOKEN=$planted")
public=$(probe public "$cfg" "$public_values")
defaults=$(probe defaults-only "$work/defaults-only.toml" "$public_values")
# The same line with a hash the allowlist does not name. About one 32-hex value in six falls under
# the rule's entropy threshold, so the probe takes the first of a fixed list of hashes (computed
# here, the same on every run) that the default rules flag, and requires the allowlisted
# configuration to flag it too. None flagged means the rules changed: that fails on its own.
lookalike=""
for i in $(seq 1 20); do
  candidate="      ('$fn_with_keyword', '$(printf 'lookalike-%s' "$i" | openssl md5 -r | cut -c1-32)'),"
  if [ "$(probe "lookalike-defaults-$i" "$work/defaults-only.toml" "$candidate")" = 1 ]; then
    lookalike="$candidate"
    break
  fi
done
if [ -n "$lookalike" ]; then
  lookalike_found=$(probe lookalike "$cfg" "$lookalike")
else
  lookalike_found=none
fi

# A PR branch that merges master in ("Update branch") and adds the token only in that merge.
m="$work/merge"
mkdir -p "$m"
git -C "$m" init -q -b master
commit_file "$m" a.txt a base
git -C "$m" checkout -q -b pr
commit_file "$m" b.txt b "pr work"
git -C "$m" checkout -q master
commit_file "$m" c.txt c "master moves on"
git -C "$m" checkout -q pr
git -C "$m" merge -q --no-commit master > /dev/null
commit_file "$m" merge-only.txt "GITHUB_TOKEN=$planted" "merge master into pr"
git -C "$m" merge-base master HEAD > "$work/merge.base"
merge_found=$(scan_probe merge)

# A commit that hides the token behind the inline allow comment.
a="$work/allow"
mkdir -p "$a"
git -C "$a" init -q
commit_file "$a" a.txt a base
git -C "$a" rev-parse HEAD > "$work/allow.base"
commit_file "$a" value.txt "GITHUB_TOKEN=$planted # gitleaks:""allow" "hide a token"
allow_found=$(scan_probe allow)

status=0
fail() { echo "::error::$1"; cat "$work/$2.log"; status=1; }
[ "$found" = 1 ] || fail "gitleaks did not find a planted GitHub token (exit $found)" planted
[ "$public" = 0 ] || fail "gitleaks flagged an allowlisted public value (exit $public)" public
if [ "$lookalike_found" = none ]; then
  echo "::error::none of the 20 lookalike hashes is flagged by the default rules alone: generic-api-key changed, and the lookalike probe proves nothing until it is updated"
  status=1
elif [ "$lookalike_found" != 1 ]; then
  fail "gitleaks let through a 32-hex value the allowlist does not name, next to a function name (exit $lookalike_found): the allowlist must match exact values" lookalike
fi
[ "$merge_found" = 1 ] || fail "the scan did not find a token added only by a merge commit (exit $merge_found)" merge
[ "$allow_found" = 1 ] || fail "the scan let an inline allow comment through (exit $allow_found)" allow

# check_made_up NAME LINE VALUE LOOKALIKE... -> the default rules flag VALUE in LINE (the entry is
# needed), the allowlist lets it through, and every LOOKALIKE in the same line is still found.
check_made_up() {
  local name="$1" line="$2" value="$3" n=0 other code
  shift 3
  # shellcheck disable=SC2059 # LINE is the format: it holds the %s.
  code=$(probe "$name-defaults" "$work/defaults-only.toml" "$(printf "$line" "$value")")
  [ "$code" = 1 ] || fail "the default rules alone do not flag the made-up value $name (exit $code): its entry is not needed, or the probe proves nothing" "$name-defaults"
  # shellcheck disable=SC2059
  code=$(probe "$name" "$cfg" "$(printf "$line" "$value")")
  [ "$code" = 0 ] || fail "gitleaks flagged the made-up value $name of a screen test (exit $code)" "$name"
  for other in "$@"; do
    n=$((n + 1))
    # shellcheck disable=SC2059
    code=$(probe "$name-lookalike-$n" "$cfg" "$(printf "$line" "$other")")
    [ "$code" = 1 ] || fail "gitleaks let through lookalike $n of the made-up value $name (exit $code): the allowlist must match exact values" "$name-lookalike-$n"
  done
}
# The lookalikes: one character changed, one more at the end, one more at the start; for the session,
# also each dot changed, which an entry with an unescaped dot would let through.
check_made_up tracking-link "$track_line" a1b2c3d4e5f6a1b2c3d4e5f6 \
  a1b2c3d4e5f6a1b2c3d4e5f7 a1b2c3d4e5f6a1b2c3d4e5f60 0a1b2c3d4e5f6a1b2c3d4e5f6
check_made_up fake-session "$session_line" header.eyJzdWIiOiJ1LTEifQ.sig \
  header.eyJzdWIiOiJ1LTIifQ.sig header.eyJzdWIiOiJ1LTEifQ.sig2 2header.eyJzdWIiOiJ1LTEifQ.sig \
  header-eyJzdWIiOiJ1LTEifQ.sig header.eyJzdWIiOiJ1LTEifQ-sig
if [ "$defaults" = 1 ]; then
  echo "::notice::without the allowlist, the default rules flag the public values: the allowlist is what lets them through."
else
  echo "::notice::the default rules alone do not flag the public values (exit $defaults): the allowlist is not exercised by them."
fi
if [ "$status" = 0 ]; then
  echo "gitleaks self-test: the planted token is found, also when only a merge adds it; the public values pass and a lookalike of one does not; the made-up test values pass and their lookalikes do not; an inline allow comment fails."
fi
exit "$status"
