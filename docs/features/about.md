# Finding the app version

Both mobile profiles link to `/profile/about`. The passenger screen
uses `profile.about` in its menu and the driver screen uses
`profile.about_title`. Both use the localized `profile.version`
string with `Constants.expoConfig?.version`. If the manifest has no
version, the placeholder is an em dash. The value cannot identify a
particular over-the-air update or native build number.

Both apps link to terms and privacy. The driver screen also links to
the blog. The web profile uses `profile.menu_about` and shows site
links, a contact link and operator information. To identify a mobile
version, check the app where the issue occurred.

This page has no database migration or dedicated switch. For a local
check, compare the passenger and driver routes with a manifest version
and with the field missing. Verify web links without sending email.
