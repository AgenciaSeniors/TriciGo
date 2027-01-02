# TG-14 item 11 — detect a public page with the wrong browser title

1. In a disposable copy of the signed-out desktop check, replace a service
   title with the home title, redirect a login title to a generic one and
   leave the blog index title on the first article. Keep the URL, page
   content and canonical link unchanged. Confirm the old check accepts them.
2. Assert a topic per public route and the login destination for redirects.
   Use the linked article headline for its own title. Keep legal HTML,
   canonical, layout, theme and error checks intact. Reject a bad canonical
   independently of the title.
3. Run the negative controls again. Run all public routes with local CMS
   responses in Chromium at 360 and 1366 CSS pixels. Count visits, not
   device checks. No requests to production or external providers.

## Local evidence

At commit a994a303 the original test accepted the home title on
`/auto`, just the brand on `/login`, and the blog index title after
opening the first post. It rejected the terms canonical on `/cookies`.
With the new assertions all four controlled substitutions failed. Make
each substitution in a disposable test copy before the title assertion,
after navigation. Do not edit production metadata to run the check.

Chromium 156 with local content passed 84/84 visits at each width
against the unchanged app build from a994a303. The linked article
check ran in all eight blog contexts. This does not measure search
ranking, Lighthouse scores, or rendering on a phone.
