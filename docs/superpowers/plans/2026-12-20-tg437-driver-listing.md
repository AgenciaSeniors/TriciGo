# TG-437 — fit the Spanish driver listing title

1. Check both localized driver listings against the Google Play limits for
   the app name (30), short description (80) and full description (4000).
   Read the named sections to avoid silently checking a different field.
2. Remove the qualifier after the Spanish name. Retain the existing name
   of the installed app. Leave the English text, package, configuration,
   review notes and store consoles alone.
3. Run `node --test scripts/qa/driver-store-listing.test.mjs` before and
   after the change. Have the release owner verify the final text in the
   console before submission.

[Google Play store listing requirements](https://support.google.com/googleplay/android-developer/answer/9859152)

On 757db753 the Spanish name failed at 36 characters, and the other five
fields passed. The revised title has 17 characters. All six checks passed
after removing the qualifier. This check counts Unicode code points after
normalizing line endings and trimming Markdown spacing. It does not validate
store approval or app configuration.
