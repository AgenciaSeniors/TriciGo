// TG-129 part 2: sections the province and city pages share. They replaced two
// copies of a fixed service grid that called the triciclo "económico y
// ecológico" and the auto good "en grupo": the services now link to their own
// pages, where the prices and the honest description live.

import Image from 'next/image';
import Link from 'next/link';
import { SERVICES } from '@/lib/services';
import es from '@tricigo/i18n/locales/es/web.json';

// Spanish on the server, like the fare block (lib/public-fares.ts); the keys are
// in es, en and pt.
const T = es.place_page;

const h2 = { fontSize: '1.35rem', fontWeight: 700, margin: '2.25rem 0 1rem', color: 'var(--text-primary)' } as const;

/** Keep all answers in the server HTML, including when prices are unavailable. */
export function PlaceQuestions({ heading, faqs }: { heading: string; faqs: { q: string; a: string }[] }) {
  return (
    <>
      <h2 style={{ ...h2, margin: '2.5rem 0 1rem' }}>{heading}</h2>
      {faqs.map(({ q, a }) => (
        <div key={q} style={{ marginBottom: '1.1rem' }}>
          <h3 style={{ fontSize: '0.98rem', fontWeight: 700, marginBottom: '0.3rem', color: 'var(--text-primary)' }}>{q}</h3>
          <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.65, fontSize: '0.92rem' }}>{a}</p>
        </div>
      ))}
    </>
  );
}

export function PlaceServices({ place }: { place: string }) {
  return (
    <>
      <h2 style={h2}>{T.services_title.replace('{{place}}', place)}</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10.5rem), 1fr))', gap: '0.75rem' }}>
        {SERVICES.map((s) => (
          <Link
            key={s.slug}
            href={`/${s.slug}`}
            className="place-choice"
            data-service-link={s.slug}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem',
              padding: '0.8rem 1rem',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-light)',
              borderRadius: '0.75rem',
              textDecoration: 'none',
              color: 'var(--text-primary)',
              fontWeight: 600,
              fontSize: '0.92rem',
            }}
          >
            <Image src={s.img} alt="" width={32} height={32} style={{ width: 32, height: 32, objectFit: 'contain' }} />
            {s.label}
          </Link>
        ))}
      </div>
    </>
  );
}

export function PlaceSteps() {
  return (
    <>
      <h2 style={h2}>{T.how_title}</h2>
      <ol style={{ paddingLeft: '1.25rem', margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: '0.95rem' }}>
        <li style={{ marginBottom: '0.5rem' }}>
          <strong>{T.step1_title}</strong> {T.step1}
        </li>
        <li style={{ marginBottom: '0.5rem' }}>
          <strong>{T.step2_title}</strong> {T.step2}
        </li>
        <li>
          <strong>{T.step3_title}</strong> {T.step3}
        </li>
      </ol>
    </>
  );
}
