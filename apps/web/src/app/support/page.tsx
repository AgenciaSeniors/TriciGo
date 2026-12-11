// /support (TG-48). The help is in the HTML the server sends, also without a
// session: whoever cannot sign in (a login code that does not arrive) still
// finds how to reach support, and a crawler sees the page. Its text is the
// client component SupportHelp, so it follows the web's language; the server
// renders it in Spanish, like the rest of the web. The account's tickets are
// the client component SupportTickets, between the contact and the questions.

import SupportHelp from './SupportHelp';

export default function SupportPage() {
  return <SupportHelp />;
}
