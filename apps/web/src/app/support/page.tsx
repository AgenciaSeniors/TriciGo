// /support (TG-48). A Server Component, so the page is in the HTML the server
// sends, also without a session: whoever cannot sign in (a login code that does
// not arrive) still finds how to reach support, and a crawler sees the page.
// The content, translated with the web i18n, is SupportHelp.

import SupportHelp from './SupportHelp';

export default function SupportPage() {
  return <SupportHelp />;
}
