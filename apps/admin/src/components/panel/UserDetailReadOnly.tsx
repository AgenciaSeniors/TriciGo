'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { RecordRides } from '@/components/panel/RecordRides';
import { RecordWalletEntries } from '@/components/panel/RecordWalletEntries';

import { getSupabaseClient, panelReadService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { formatAdminDate } from '@/lib/formatDate';
import { USER_LEVEL_LABEL, USER_ROLE_LABEL, labelFor } from '@/lib/labels';
import { Field } from './Field';
import { useRecordSection } from '@/hooks/useRecordSection';
import { personLabel } from '@/components/data/PersonCell';
import { RecordSectionState } from './RecordSectionState';
import { ReviewsReadOnly } from './ReviewsReadOnly';

/** Both detail pages can look up the profile id here, including for a user with another role. */
export function DriverProfileLink({ userId }: { userId: string }) {
  const { t } = useTranslation('admin');
  const [profile, setProfile] = useState<{ id: string; user_id: string } | null>(null);

  useEffect(() => {
    let current = true;
    void getSupabaseClient()
      .from('panel_driver_profiles')
      .select('id, user_id')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (current) setProfile(data);
      }, () => { if (current) setProfile(null); });
    return () => { current = false; };
  }, [userId]);

  if (!profile || profile.user_id !== userId) return null;
  return (
    <Link href={`/drivers/${profile.id}`} className="text-sm text-primary-700 hover:underline dark:text-primary-400">
      {t('people.driver_record')}
    </Link>
  );
}

/** A user as marketing sees it (00663): no wallet, transfers, penalties or actions. */
export function UserDetailReadOnly({ userId }: { userId: string }) {
  const { t } = useTranslation('admin');
  const read = useCallback(() => panelReadService.getUserDetail(userId), [userId]);
  const section = useRecordSection(userId, read);
  const data = section.data;
  const error = section.unavailable;
  const load = section.retry;

  // As the admin user page: the list, then the person (a generic word until they load).
  const usersCrumb = { label: t('panel_view.breadcrumb_users', { defaultValue: 'Usuarios' }), href: '/users' };
  const userWord = t('panel_view.breadcrumb_user', { defaultValue: 'Usuario' });
  const placeholderBreadcrumb = <AdminBreadcrumb items={[usersCrumb, { label: userWord }]} />;

  if (error) return <>{placeholderBreadcrumb}<AdminErrorBanner message={t('panel_view.not_available')} onRetry={() => void load()} /></>;
  if (data === undefined) return <>{placeholderBreadcrumb}<AdminTableSkeleton rows={5} columns={2} /></>;
  if (data === null) {
    return (
      <>
        {placeholderBreadcrumb}
        <p className="py-24 text-center text-ink-subtle">{t('users.user_not_found', { defaultValue: 'Usuario no encontrado' })}</p>
      </>
    );
  }

  const { user: u } = data;
  return (
    <div>
      <AdminBreadcrumb items={[usersCrumb, { label: personLabel(u.id, u) }]} />
      <div className="flex flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold text-ink">{personLabel(u.id, u)}</h1>
          <span className="text-[12.5px] text-ink-muted">{labelFor(t, USER_ROLE_LABEL, u.role)}</span>
          <DriverProfileLink userId={u.id} />
        </header>
        <SectionCard title={t('panel_view.user_profile', { defaultValue: 'Datos' })}>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('panel_view.user_phone', { defaultValue: 'Teléfono' })}>{u.phone ?? '—'}</Field>
            <Field label={t('panel_view.user_email', { defaultValue: 'Correo' })}>{u.email ?? '—'}</Field>
            <Field label={t('panel_view.user_signed_up', { defaultValue: 'Alta' })}>{formatAdminDate(u.created_at)}</Field>
            <Field label={t('panel_view.user_level', { defaultValue: 'Nivel' })}>
              {u.level ? labelFor(t, USER_LEVEL_LABEL, u.level) : '—'}
            </Field>
            <Field label={t('panel_view.user_active', { defaultValue: 'Cuenta activa' })}>
              {u.is_active ? t('panel_view.yes', { defaultValue: 'Sí' }) : t('panel_view.no', { defaultValue: 'No' })}
            </Field>
          </dl>
        </SectionCard>
        <SectionCard title={t('panel_view.user_rides', { defaultValue: 'Viajes como pasajero' })}>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Field label={t('panel_view.user_rides_total', { defaultValue: 'Pedidos' })}>{data.ridesAsCustomer ?? <RecordSectionState retry={load} />}</Field>
            <Field label={t('panel_view.user_rides_completed', { defaultValue: 'Completados' })}>{data.completedAsCustomer ?? <RecordSectionState retry={load} />}</Field>
            <Field label={t('panel_view.user_rides_canceled', { defaultValue: 'Cancelados' })}>{data.canceledAsCustomer ?? <RecordSectionState retry={load} />}</Field>
            <Field label={t('panel_view.user_spent', { defaultValue: 'Gastado en viajes' })}>{t('panel_view.not_available')}</Field>
          </dl>
        </SectionCard>
        <RecordRides id={u.id} />
        <RecordWalletEntries userId={u.id} />
        <ReviewsReadOnly userId={u.id} />
      </div>
    </div>
  );
}
