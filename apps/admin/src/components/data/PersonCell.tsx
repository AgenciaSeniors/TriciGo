'use client';

import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n';
import type { PanelPerson } from '@tricigo/types';
import { realEmail } from '@tricigo/utils';
import { USER_ROLE_LABEL, labelFor } from '@/lib/labels';

// The seeded platform account also stands in for automated audit events (00007, 00606).
export const PLATFORM_USER_ID = '00000000-0000-0000-0000-000000000001';

interface PersonCellProps {
  /** A driver profile id when driver is true, otherwise the user id from the parent row. */
  id: string | null | undefined;
  driver?: boolean;
  person?: PanelPerson | null;
  emptyLabel?: string;
  showPhone?: boolean;
}

export function personLabel(id: string, person?: PanelPerson | null) {
  return person?.full_name?.trim() || person?.phone?.trim() || realEmail(person?.email) || `${id.slice(0, 8)}…`;
}

export function PersonCell({ id, driver, person, emptyLabel, showPhone }: PersonCellProps) {
  const { t } = useTranslation('admin');
  if (!id || (!driver && id === PLATFORM_USER_ID)) {
    return <span className="text-ink-muted">{emptyLabel ?? t('people.platform')}</span>;
  }

  const label = personLabel(id, person);
  const phone = showPhone && person?.full_name?.trim() && person.phone?.trim();
  const role = person?.role ? labelFor(t, USER_ROLE_LABEL, person.role) : null;

  return (
    <Link
      href={`/${driver ? 'drivers' : 'users'}/${id}`}
      className="group/person inline-flex max-w-full items-center gap-2 rounded-md text-left align-middle focus-visible:outline-primary-500"
    >
      <span
        aria-hidden="true"
        className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full bg-primary-500/10 text-[12px] font-semibold text-primary-700 dark:text-primary-400"
      >
        {label.charAt(0).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="break-words text-sm font-medium text-primary-700 group-hover/person:underline dark:text-primary-400">
          {label}
        </span>
        {role && <span className="text-xs text-ink-muted">{role}</span>}
        {phone && <span className="text-xs text-ink-muted">{phone}</span>}
      </span>
    </Link>
  );
}
