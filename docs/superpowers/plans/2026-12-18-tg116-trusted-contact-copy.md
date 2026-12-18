# TG-116 — Explain trusted contact alerts before adding someone

Scope: shared rider, driver and web copy in Spanish, English and Portuguese.
Keep the controls, defaults, contact data and notification paths unchanged.

1. Exercise the actual common namespace strings used by both mobile profile
   screens, both add sheets and the web profile. Check the five-contact limit,
   access without the app, the two independent routes to SOS, the tracking
   link and the distinction between driving and riding. Run against master.
2. Explain the channels before the user saves. Automatic sharing covers SOS
   and trip updates, while the emergency setting alone covers SOS. An email
   address takes priority over SMS for trip updates (00497). A sender who
   does not accompany the package gets no contact trip updates (00704).
   A guest booking also skips the requester's SOS to contacts (00771 and
   broadcast-emergency). Drivers can still send SOS when driving.
3. Run the content tests, vocabulary and parity checks, utility suite, type
   checks and the existing simulated contact screens. Keep device layout,
   real SMS and email delivery outside the evidence. Review each locale in
   the profile and add form on a small device before release.
