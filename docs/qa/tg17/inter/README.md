# TG-17 · The website in Inter

Before (Montserrat) and after (Inter), light and dark, at 360 and 1366 px.
Synthetic data; there is no map token locally, so the map shows its message.
In the container that took them `system-ui` is also Inter, so the "before" of
/track looks close to the "after": it named a family the site did not load and
came out in the font of each phone.

## Reproduction

Build master and the two branches of the change together (`claude/web-inter`
and `claude/web-inter-own-families`), serve both, and open 25 pages in Chromium in
Spanish, English and Portuguese at 320, 360, 768 and 1440 px, with the browser
text at 16 and at 32 px (600 views for each build). In each one compare, text
by text: the lines it takes, whether it leaves its box or is cut by it, whether
a word is split in two, and whether the page scrolls sideways.

| 600 views per build | Montserrat | Inter |
| --- | ---: | ---: |
| Pages that scroll sideways | 77 | 66 |
| Texts with a word split in two | 169 | 121 |
| Texts out of their box | 240 | 218 |
| Texts cut sideways | 132 | 128 |
| Texts in fewer lines than before | | 1,567 |
| Texts in more lines than before | | 57 |

What is left was there before the change. Font files of a page: 105.5 KB
before, 89.1 KB after (latin 38.0 to 33.1 KB, latin-ext 67.6 to 56.0 KB).

`scripts/web-fonts/cut-inter.sh` makes the files from the Google Fonts source.
