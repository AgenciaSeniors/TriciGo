import Link from 'next/link';
import { COVERAGE_PATH, coverageNote } from '@/lib/coverageClaim';

// Says honestly where the service runs today, on province and city pages (TG-124).
export function CoverageNote({ provinceSlug, place }: { provinceSlug: string; place: string }) {
  return (
    <p
      data-coverage-note
      style={{
        padding: '0.85rem 1rem',
        marginBottom: '1.75rem',
        border: '1px solid var(--border-light)',
        borderRadius: '0.75rem',
        background: 'var(--bg-card)',
        color: 'var(--text-secondary)',
        fontSize: '0.95rem',
        lineHeight: 1.6,
      }}
    >
      {coverageNote(provinceSlug, place)}{' '}
      <Link href={COVERAGE_PATH} style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
        Dónde funcionamos
      </Link>
    </p>
  );
}
