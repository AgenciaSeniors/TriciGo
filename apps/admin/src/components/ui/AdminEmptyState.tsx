'use client';
import React from 'react';
import { Package } from 'lucide-react';

interface AdminEmptyStateProps {
  icon?: React.ReactNode;
  title?: string;
  description?: string;
  /** Alias for description — use either prop */
  message?: string;
  action?: { label: string; onClick: () => void };
}

export function AdminEmptyState({ icon, title, description, message, action }: AdminEmptyStateProps) {
  const renderedIcon = icon ?? <Package className="w-10 h-10 text-ink-subtle" aria-hidden="true" />;
  const desc = description ?? message;

  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <div className="mb-3">{renderedIcon}</div>
      {title && <h3 className="text-lg font-semibold text-ink mb-1">{title}</h3>}
      {desc && <p className="text-sm text-ink-muted mb-4">{desc}</p>}
      {action && (
        // Black on the brand orange (6.3:1): white on it is 3.3:1.
        <button type="button" onClick={action.onClick} className="min-h-11 text-sm bg-primary-500 hover:bg-primary-400 text-black px-4 py-2 rounded-lg font-medium transition-colors">
          {action.label}
        </button>
      )}
    </div>
  );
}
