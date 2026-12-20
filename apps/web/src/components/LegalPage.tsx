import type { CSSProperties, ReactNode } from 'react';
import { headingId } from '@/lib/textBlocks';

// One layout for the long legal pages (TG-128: F84, V11): the title, the date,
// a table of contents with anchors, and each section under a real h2 that
// stands apart from the body text. /terms and /privacy fill it from the CMS
// text (lib/textBlocks.ts); /refunds, /delivery-policy, /aml and /cookies from
// their own JSX. No hooks, so it renders on the server.

// Keep room for enlarged text and let even an unbroken reference wrap in either CMS format.
export const legalPageStyle: CSSProperties = {
  maxWidth: 800,
  margin: '0 auto',
  padding: '3rem min(5vw, 1.5rem)',
  overflowWrap: 'anywhere',
};

export interface LegalPageSection {
  title: string;
  content: ReactNode;
  /** The anchor. By default it comes from the title. */
  id?: string;
}

/** Sections up to this many have no table of contents: the page fits on a screen. */
const TOC_MIN_SECTIONS = 3;

export function LegalPage({
  title,
  lead,
  updated,
  intro,
  sections,
  tocLabel,
  children,
}: {
  title: ReactNode;
  lead?: ReactNode;
  updated?: ReactNode;
  intro?: ReactNode;
  sections: LegalPageSection[];
  /** "En esta página", in the page's language. */
  tocLabel: string;
  children?: ReactNode;
}) {
  const used = new Set<string>();
  const withIds = sections.map((s) => ({ ...s, id: s.id ?? headingId(s.title, used) }));

  return (
    <main style={legalPageStyle}>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem', color: 'var(--text-primary)', lineHeight: 1.2 }}>
        {title}
      </h1>
      {lead && (
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem', marginBottom: '0.5rem' }}>{lead}</p>
      )}
      {updated && (
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem', marginBottom: '0.5rem' }}>{updated}</p>
      )}

      {intro && (
        <div style={{ color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: '0.95rem', marginTop: '1.5rem' }}>
          {intro}
        </div>
      )}

      {withIds.length >= TOC_MIN_SECTIONS && (
        <nav
          aria-label={tocLabel}
          style={{
            margin: '2rem 0 2.5rem',
            padding: '1.25rem min(5vw, 1.5rem)',
            border: '1px solid var(--border-light)',
            borderRadius: '1rem',
            background: 'var(--bg-card)',
          }}
        >
          <p style={{ fontSize: '0.8rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-tertiary)', marginBottom: '0.75rem' }}>
            {tocLabel}
          </p>
          <ol style={{ paddingLeft: '1.25rem', margin: 0, lineHeight: 1.8, fontSize: '0.9rem' }}>
            {withIds.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  style={{
                    color: 'var(--primary-text)',
                    fontWeight: 600,
                    textDecoration: 'none',
                    // The sticky header can wrap above the document's 80px scroll padding.
                    scrollMarginBlock: 'min(6rem, 35vh) 6px',
                  }}
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}

      {withIds.map((s) => (
        <section key={s.id} id={s.id} style={{ marginTop: '2rem', scrollMarginTop: '5rem' }}>
          <h2
            style={{
              fontSize: '1.25rem',
              fontWeight: 700,
              marginBottom: '0.75rem',
              color: 'var(--text-primary)',
              paddingBottom: '0.4rem',
              borderBottom: '1px solid var(--border-light)',
            }}
          >
            {s.title}
          </h2>
          <div style={{ color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: '0.95rem' }}>{s.content}</div>
        </section>
      ))}

      {children}
    </main>
  );
}
