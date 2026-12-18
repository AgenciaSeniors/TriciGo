# Finding legal documents

The guides link to the current documents and do not restate policy,
translate contracts or record consent. No feature flag gates these routes.
Both profile menus open About, which links to the terms and privacy screens.
The driver review step also links to terms. Opening a page does not verify
contract acceptance. Keep the driver contract and its separate translation
out of this guide.

Both apps read the terms and privacy slugs with `cmsService.getContent`.
The reader prefers English for English locales and Spanish otherwise.
The rider reader can display the other language if necessary, refreshes on
focus and ignores late requests. Driver terms and privacy have separate
readers. Their retry logic differs. Do not promise a Portuguese legal text.
When the embedded page fails, use Retry if shown or follow the public URL.

Web terms and privacy start with server-rendered CMS data and revalidate
after 600 seconds. Refunds, AML and cookies have their own pages. The cookies
page can reopen the cookie choice. Check links against all five routes,
exercise rider fallback and refresh with synthetic fixtures, and check the
web legal page and cookies suites. Verify native WebView failures and actual
device navigation separately. The help content does not change the CMS.
