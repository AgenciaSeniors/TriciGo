'use client';

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

interface SortableHeaderProps {
  label: string;
  sortKey: string;
  currentSortKey: string | null;
  sortDirection: 'asc' | 'desc';
  onSort: (key: string) => void;
  className?: string;
}

export function SortableHeader({ label, sortKey, currentSortKey, sortDirection, onSort, className = '' }: SortableHeaderProps) {
  const isActive = currentSortKey === sortKey;
  const Icon = isActive ? (sortDirection === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={isActive ? (sortDirection === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={label}
        className={`inline-flex w-full items-center gap-1 select-none hover:bg-surface-sunken transition-colors focus-visible:-outline-offset-4 ${className}`}
      >
        {label}
        {/* The direction is said by aria-sort; the arrows are the ones of DataTable. */}
        <Icon className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-ink' : 'text-ink-subtle'}`} strokeWidth={2} aria-hidden="true" />
      </button>
    </th>
  );
}
