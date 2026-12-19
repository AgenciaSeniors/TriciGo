'use client';

// At 200% text size two fixed button gutters can split a single action word.
const actionStyle = {
  display: 'inline-flex',
  maxWidth: '100%',
  paddingInline: 'min(6vw, var(--space-lg))',
  marginTop: '0.5rem',
};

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
      <span style={{ fontSize: '2.5rem', display: 'block', marginBottom: '0.75rem' }}>{icon}</span>
      <h3 style={{ fontSize: 'clamp(1rem, 10vw, var(--text-xl))', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.25rem' }}>{title}</h3>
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
