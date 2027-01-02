'use client';

import type { ComponentProps } from 'react';
import { Inbox, ListEnd, SearchX } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { DataEmptyState } from './DataEmptyState';
import type { PaginationState } from './DataTablePagination';

type Props = {
  /** What to say when the list has nothing at all. */
  empty?: Omit<ComponentProps<typeof DataEmptyState>, 'standalone'>;
  /** A filter or a search is on. */
  filtered?: boolean;
  onClearFilters?: () => void;
  pagination?: PaginationState;
  onPaginationChange?: (next: PaginationState) => void;
};

/**
 * A list that was read and has no rows, in one of three ways that are not the same thing (TG-15):
 * past the last page, nothing matches the filters, or nothing at all. «Sin campañas. Crea la
 * primera» on page 3, or «Sin reseñas aún» with a filter on, was false.
 */
export function ListEmptyState({ empty, filtered, onClearFilters, pagination, onPaginationChange }: Props) {
  const { t } = useTranslation('admin');
  if (pagination && pagination.page > 0 && onPaginationChange) {
    return (
      <DataEmptyState
        icon={ListEnd}
        title={t('pagination.no_more_title')}
        body={t('pagination.no_more_body')}
        action={{ label: t('pagination.first_page'), onClick: () => onPaginationChange({ ...pagination, page: 0 }) }}
      />
    );
  }
  if (filtered) {
    return (
      <DataEmptyState
        icon={SearchX}
        title={t('filters.none_match_title')}
        body={t('filters.none_match_body')}
        action={onClearFilters ? { label: t('filters.clear_all'), onClick: onClearFilters } : undefined}
      />
    );
  }
  return <DataEmptyState {...(empty ?? { icon: Inbox, title: t('common.nothing_yet') })} />;
}
