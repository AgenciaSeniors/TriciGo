'use client';

import { useTranslation } from '@tricigo/i18n';

interface AdminTableSkeletonProps {
  rows?: number;
  columns?: number;
}

export function AdminTableSkeleton({ rows = 5, columns = 4 }: AdminTableSkeletonProps) {
  const { t } = useTranslation('admin');
  return (
    <div role="status" className="animate-pulse">
      <span className="sr-only">{t('common.loading')}</span>
      {/* Header */}
      <div className="flex gap-4 mb-3 px-4 py-3 bg-surface-sunken rounded-t-lg">
        {Array.from({ length: columns }).map((_, i) => (
          <div key={i} className="h-4 bg-line-strong rounded flex-1" />
        ))}
      </div>
      {/* Rows */}
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-4 px-4 py-4 border-b border-line">
          {Array.from({ length: columns }).map((_, c) => (
            <div key={c} className={`h-3 bg-line-strong rounded flex-1 ${c === 0 ? 'max-w-[200px]' : ''}`} />
          ))}
        </div>
      ))}
    </div>
  );
}
