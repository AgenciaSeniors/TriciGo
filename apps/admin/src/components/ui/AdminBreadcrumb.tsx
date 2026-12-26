'use client';

import { Fragment } from 'react';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n';

interface BreadcrumbItem { label: string; href?: string; }

export function AdminBreadcrumb({ items }: { items: BreadcrumbItem[] }) {
  const { t } = useTranslation('admin');
  return (
    <nav className="[overflow-wrap:anywhere] text-sm text-ink-muted mb-4" aria-label={t('header.breadcrumb')}>
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && <span aria-hidden="true"> / </span>}
          {item.href ? (
            <Link href={item.href} className="hover:text-primary-700 dark:hover:text-primary-500 transition-colors">{item.label}</Link>
          ) : (
            <span aria-current={i === items.length - 1 ? 'page' : undefined} className="text-ink font-medium">{item.label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
