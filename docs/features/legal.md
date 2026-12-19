# Finding legal documents

The guides link to the current documents and do not restate policy,
translate contracts or record consent. No feature flag gates these routes.
Both profile menus open About, which links to the terms and privacy screens.
The driver review step also links to terms. Opening a page does not verify
contract acceptance. Keep the driver contract and its separate translation
out of this guide.

Both apps read the terms and privacy slugs with `cmsService.getContent`.
The rider reader and the driver's shared `DriverLegalDocument` prefer
English for English locales and Spanish otherwise. A blank translation
falls back to the other language. Both readers refresh on focus and
ignore older completions. Neither guarantees a Portuguese legal text.

For the driver app at db1d03bc, a failed read or two blank bodies open
the public page. On native devices, `onError` and `onHttpError` only
apply to the current attempt. Retry starts another CMS read and can
remount the WebView. Expo web uses an iframe. Check the terms and
privacy routes with the driverLegalReads screen tests before release.

Web terms and privacy start with server-rendered CMS data and revalidate
after 600 seconds. Refunds, AML and cookies have their own pages. The cookies
page can reopen the cookie choice. Check links against all five routes,
exercise rider fallback and refresh with synthetic fixtures, and check the
web legal page and cookies suites. Verify native WebView failures and actual
device navigation separately. The help content does not change the CMS.
