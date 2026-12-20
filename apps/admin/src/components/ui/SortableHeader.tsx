'use client';
import React from 'react';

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
        <span className={`text-xs ${isActive ? 'text-primary-500' : 'text-neutral-400'}`}>
          {isActive ? (sortDirection === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
    </th>
  );
}
