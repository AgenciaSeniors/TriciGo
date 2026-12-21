'use client';

// At 200% text size two fixed button gutters can split a single action word.
const actionStyle = {
  display: 'inline-flex',
  maxWidth: '100%',
  paddingInline: 'min(6vw, var(--space-lg))',
  marginTop: '0.5rem',
};

// Existing pages pass emoji identifiers. Keep their contract but draw the
// same line icons on every platform. Only the title describes the state.
const clipboard = 'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3 M9 3h6v4H9z M8 12h8 M8 16h5';
const drawings = new Map([
  ['📋', clipboard],
  ['⏰', 'M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M12 9v4l3 2 M3 6l4-4 M17 2l4 4 M7 19l-2 3 M17 19l2 3'],
  ['🔁', 'M4 11V9a3 3 0 0 1 3-3h13 M16 2l4 4-4 4 M20 13v2a3 3 0 0 1-3 3H4 M8 14l-4 4 4 4'],
  ['🚧', 'M2 6h20v8H2z M6 14v6 M18 14v6 M4 20h4 M16 20h4 M4 14l5-8 M11 14l5-8 M18 14l4-6'],
  ['⚠️', 'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z M12 9v5 M12 17h.01'],
  ['🔍', 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0 M15 15l6 6'],
  ['🔔', 'M6 10a6 6 0 0 1 12 0c0 4 1 5 3 7H3c2-2 3-3 3-7 M12 2v2 M10 20a2.3 2.3 0 0 0 4 0'],
  ['🚗', 'M4 10l2-5h12l2 5 M3 10h18v8H3z M5 18v2 M19 18v2 M6 14h2 M16 14h2'],
  ['💰', 'M20 8H5a2 2 0 0 1 0-4h12v4 M3 6v12a2 2 0 0 0 2 2h15V8 M20 12h-4a2 2 0 1 0 0 4h4'],
  ['📄', 'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h4'],
  ['🎚️', 'M3 6h3m4 0h11 M3 12h11m4 0h3 M3 18h5m4 0h9 M6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M8 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  ['👥', 'M5 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M2 20a7 6 0 0 1 14 0 M16 5a3.5 3.5 0 0 1 0 7 M18 15q4 1 4 5'],
]);

function EmptyStateIcon({ icon }: { icon: string }) {
  return (
    <span aria-hidden="true" style={{
      display: 'grid', placeItems: 'center', margin: '0 auto 0.75rem',
      width: 56, height: 56, borderRadius: 'var(--radius-full)',
      background: 'var(--primary-alpha-10)', color: 'var(--primary-text)',
    }}>
      <svg width="28" height="28" viewBox="0 0 24 24" focusable="false"
        fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={drawings.get(icon) ?? clipboard} />
      </svg>
    </span>
  );
}

export function WebEmptyState({ icon = '📋', title, description, action }: {
  icon?: string; title: string; description?: string;
  // `href` → link; `onClick` → button (for in-page actions like resetting a
  // filter or scrolling to a section). Provide one or the other.
  action?: { label: string; href?: string; onClick?: () => void };
}) {
  return (
    <div style={{
      textAlign: 'center',
      padding: '3rem min(3vw, 1rem)',
      overflowWrap: 'anywhere',
      color: 'var(--text-tertiary)',
      animation: 'fadeInUp 0.4s ease',
    }}>
      <EmptyStateIcon icon={icon} />
      <h2 style={{ fontSize: 'clamp(1rem, 10vw, var(--text-xl))', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.25rem' }}>{title}</h2>
      {description && <p style={{ fontSize: 'var(--text-base)', marginBottom: '1rem', lineHeight: 1.5 }}>{description}</p>}
      {action && (action.onClick ? (
        <button
          type="button"
          onClick={action.onClick}
          className="btn-base btn-primary-solid"
          style={{ ...actionStyle, cursor: 'pointer', border: 'none' }}
        >
          {action.label}
        </button>
      ) : (
        <a
          href={action.href}
          className="btn-base btn-primary-solid"
          style={actionStyle}
        >
          {action.label}
        </a>
      ))}
    </div>
  );
}
