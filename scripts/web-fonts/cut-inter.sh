#!/bin/bash
# Cuts the Inter files of the website from the font of Google Fonts:
#   apps/web/src/app/fonts/Inter-latin{,-ext}.woff2   the pages (app/webFonts.ts)
#   apps/web/public/share-fonts/Inter-{500,800}.ttf   the share images (lib/shareImageFonts.ts)
# Run from the repo root; needs `pip install fonttools brotli`. Only to change
# weights, letters or version: the files it writes are in git.
set -euo pipefail

SOURCE='https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz,wght%5D.ttf'
SHA256=29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031 # Inter 4.001
PAGES=apps/web/src/app/fonts
SHARE=apps/web/public/share-fonts

# Google's subsets, plus the arrows and «≈» the pages write. The same ranges
# are the unicode-range of each file in app/webFonts.ts.
LATIN='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2195,U+2212,U+2215,U+2248,U+FEFF,U+FFFD'
LATIN_EXT='U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
SHARE_LETTERS='U+0020-007E,U+00A0-017F,U+0218-021B,U+2010-2015,U+2018-201E,U+2022,U+2026,U+20AC,U+2190-2193,U+2212'
FEATURES='kern,mark,mkmk,ccmp,locl,calt,tnum,pnum'

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -sfL "$SOURCE" -o "$tmp/Inter.ttf"
echo "$SHA256  $tmp/Inter.ttf" | sha256sum -c --quiet

# The pages: the text size (opsz 14), as in the apps, and weights 400 to 800.
fonttools varLib.instancer "$tmp/Inter.ttf" opsz=14 wght=400:800 -o "$tmp/pages.ttf" --no-recalc-timestamp -q
pyftsubset "$tmp/pages.ttf" --unicodes="$LATIN" --layout-features="$FEATURES" --flavor=woff2 --output-file="$PAGES/Inter-latin.woff2"
pyftsubset "$tmp/pages.ttf" --unicodes="$LATIN_EXT" --layout-features="$FEATURES" --flavor=woff2 --output-file="$PAGES/Inter-latin-ext.woff2"

# The share images: next/og reads neither woff2 nor variable fonts. Their text
# is large, so they use the display size (opsz 32).
for weight in 500 800; do
  fonttools varLib.instancer "$tmp/Inter.ttf" opsz=32 wght=$weight -o "$tmp/$weight.ttf" --no-recalc-timestamp -q
  pyftsubset "$tmp/$weight.ttf" --unicodes="$SHARE_LETTERS" --layout-features=kern,ccmp,locl,mark --no-hinting --output-file="$SHARE/Inter-$weight.ttf"
done
ls -l "$PAGES" "$SHARE"
