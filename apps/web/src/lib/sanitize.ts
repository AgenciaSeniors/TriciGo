// isomorphic-dompurify runs DOMPurify in both environments: native DOMPurify in
// the browser (privacy/terms client pages) and a jsdom-backed window on the
// server (the blog Server Components render the post body during SSR). Plain
// `dompurify` needs a DOM and silently returns '' under Node, which would strip
// every blog post body from the server-rendered HTML — the exact content we
// need crawlers to see.
import DOMPurify from 'isomorphic-dompurify';

export const ALLOWED_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr',
  'ul', 'ol', 'li',
  'a', 'strong', 'em', 'b', 'i', 'u', 'span', 'div',
  'img', 'figure', 'figcaption',
  'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'sub', 'sup', 'small',
];

// No `style` or `class`: with either one a body can cover the whole page with a
// link to another site (position: fixed, or our own .modal-overlay). The look
// of a body comes from the CSS of its page.
const ALLOWED_ATTR = [
  'href', 'src', 'alt', 'title',
  'target', 'rel',
  'width', 'height',
];

export function sanitizeHtml(dirty: string): string {
  return DOMPurify.sanitize(dirty, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
  });
}
