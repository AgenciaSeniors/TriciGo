'use client';

// The places of a pilot business where a driver picks up, on /businesses/[id]
// (TG-444, 00843). Its own admins keep them; the panel reads them. A company
// that is not in the pilot has none, and no title for them.

import { useCallback, useRef } from 'react';
import { MapPin } from 'lucide-react';
import { businessService, type BusinessPickup } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { useRecordSection } from '@/hooks/useRecordSection';

export function BusinessPlaces({ accountId }: { accountId: string }) {
  const { t } = useTranslation('admin');
  const read = useCallback(async () => {
    const [pilot, places] = await Promise.all([businessService.isPilot(accountId).catch(() => false), businessService.getPickups(accountId)]);
    return { pilot, places };
  }, [accountId]);
  const section = useRecordSection(accountId, read);
  const places = section.data?.places;
  // Read again after a failure, it stays where the button was.
  const failedOnce = useRef(false);
  if (section.unavailable) failedOnce.current = true;
  if (section.loading ? !failedOnce.current : !section.unavailable && (!places || (places.length === 0 && !section.data?.pilot))) return null;

  const columns: DataColumn<BusinessPickup>[] = [
    { id: 'name', header: t('common.name', { defaultValue: 'Nombre' }), cell: (place) => place.name, primary: true },
    { id: 'address', header: t('businesses.pilot_address'), cell: (place) => place.address, secondary: true },
    { id: 'instructions', header: t('businesses.pilot_instructions'), cell: (place) => place.instructions ?? '-' },
  ];
  return (
    <section>
      <h3 className="text-sm font-medium text-ink-muted mb-3">{t('businesses.pilot_places_title')}</h3>
      <DataTable
        columns={columns}
        rows={places ?? []}
        keyField="id"
        loading={section.loading}
        error={section.unavailable ? t('businesses.pilot_places_error') : null}
        onRetry={section.retry}
        empty={{ icon: MapPin, title: t('businesses.pilot_places_none') }}
        density="dense"
      />
    </section>
  );
}
