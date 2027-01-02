#!/usr/bin/env bash
# Scans the commits <base>..HEAD of a repository the way the PR check does. The workflow and the
# self-test both call this file, so the self-test proves the same passes the real scan runs.
#   scripts/ci/gitleaks-scan.sh <path-to-gitleaks> <path-to-.gitleaks.toml> <repo-dir> <base-commit>
# Exit 0 clean, 1 a finding or an inline allow comment, other codes gitleaks or git failed.
#
# gitleaks skips a line that carries its inline allow comment and the findings listed in a
# .gitleaksignore. Both would come from the PR itself: the first fails the scan, the second is
# removed and the ignore path points to an empty folder. The marker is assembled at run time, so
# no file of the repository carries it.
set -eu
gl="$1"
cfg="$2"
repo="$3"
base="$4"
marker="gitleaks:""allow"

# --cc shows, for a merge commit, only the lines that come from neither parent, so a line added
# by a conflict resolution or an edit during the merge counts, and master's own lines do not.
if git -C "$repo" log --format= -p -U0 --cc --no-color --no-ext-diff "$base..HEAD" \
    | grep -E '^[+ ]?\+' | grep -vE '^\+\+\+ ' | grep -F "$marker"; then
  echo "::error::these commits add the inline allow comment of gitleaks ($marker). A public value goes in .gitleaks.toml, in its own PR."
  exit 1
fi

rm -f "$repo/.gitleaksignore"
noignore="$(mktemp -d)"
trap 'rm -rf "$noignore"' EXIT

scan() {
  "$gl" git "$repo" --config "$cfg" --gitleaks-ignore-path "$noignore" --log-opts="$1" \
    --no-banner --redact --exit-code 1
}

echo "scanning $(git -C "$repo" rev-list --count --no-merges "$base..HEAD") commit(s)"
scan "--no-merges $base..HEAD"

# A merge commit can bring lines of its own, which the first pass never reads. The merges of the
# first-parent line are read against their first parent: in CI that is GitHub's merge commit (the
# PR's net change), plus the PR's own merges. Lines that other PRs brought through "Update branch"
# are not read again. A line that an earlier merge added and a later commit removed is missed.
merges=$(git -C "$repo" rev-list --count --merges --first-parent "$base..HEAD")
if [ "$merges" -gt 0 ]; then
  echo "scanning $merges merge commit(s) against their first parent"
  scan "--merges --first-parent --diff-merges=first-parent $base..HEAD"
fi
