import './legal-document.css';
import { LegalPage, legalPageStyle, legalTitleStyle } from '@/components/LegalPage';
import { TextBlocksView } from '@/components/TextBlocksView';
import { sanitizeHtml } from '@/lib/sanitize';
import { looksLikeHtml, parseTextBlocks, splitSections } from '@/lib/textBlocks';

// /terms and /privacy with their text from cms_content (TG-128: F84, V11). The
// text is plain, written in the admin: it is read into sections with a table
// of contents, without changing a word. If someone writes HTML there one day,
// it is shown sanitized, as before.

export function CmsLegalPage({ title, body, tocLabel }: { title: string; body: string; tocLabel: string }) {
  if (looksLikeHtml(body)) {
    return (
      <main data-public="legal" style={legalPageStyle}>
        <h1 style={{ ...legalTitleStyle, marginBottom: '2rem' }}>{title}</h1>
        <div
          style={{ color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: '0.95rem' }}
          className="legal-document prose prose-neutral max-w-none"
          dangerouslySetInnerHTML={{ __html: sanitizeHtml(body.replace(/\n/g, '<br />')) }}
        />
      </main>
    );
  }

  const { intro, sections } = splitSections(parseTextBlocks(body));
  return (
    <LegalPage
      title={title}
      tocLabel={tocLabel}
      intro={intro.length ? <TextBlocksView blocks={intro} /> : undefined}
      sections={sections.map((s) => ({
        id: s.id,
        title: s.title,
        content: <TextBlocksView blocks={s.blocks} />,
      }))}
    />
  );
}
