'use client';

// The places of a pilot business where a driver picks up (TG-444, 00843). Its
// admins keep them. One place is a branch and its door: two doors, two places.

import { useEffect, useRef, useState } from 'react';
import { AppError, businessService, type BusinessPickup } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Button, IconButton } from '@/components/ui/Button';
import { Group, List, Row } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';
import { PlaceForm } from './PlaceForm';

/** What the server refuses about a place, by its code. */
const REFUSALS: Record<string, { textKey: string; field: boolean }> = {
  CORPORATE_PICKUP_NAME: { textKey: 'business_places.error.name', field: true },
  CORPORATE_PICKUP_LIMIT: { textKey: 'business_places.error.limit', field: false },
  CORPORATE_NOT_ADMIN: { textKey: 'business_places.error.not_admin', field: false },
};
const FAILED = { textKey: 'business_places.error.generic', field: false };
const refusalOf = (err: unknown) => (err instanceof AppError && REFUSALS[err.code]) || FAILED;
const byName = (a: BusinessPickup, b: BusinessPickup) => a.name.localeCompare(b.name);

export function CompanyPlaces({ accountId }: { accountId: string }) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const { confirm, dialog } = useConfirmDialog();
  const places = useRead(accountId, businessService.getPickups);
  /** 'new', or the one that is being changed. */
  const [form, setForm] = useState<'new' | BusinessPickup | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [said, setSaid] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  // The form leaves with the focus of who saved: the row of the place takes it.
  const [landOn, setLandOn] = useState<{ id: string } | null>(null);
  const landing = useRef<HTMLLIElement>(null);
  useEffect(() => { landing.current?.focus(); }, [landOn]);

  // A server without places: nothing to say about them.
  if (places.data === null) return null;

  const save = async (place: Omit<BusinessPickup, 'id'>) => {
    const saved = await businessService.savePickup(accountId, form === 'new' || !form ? null : form.id, place);
    places.change((now) => [...(now ?? []).filter((one) => one.id !== saved.id), saved].sort(byName));
    setForm(null);
    setSaid({ tone: 'success', text: t('business_places.saved', { name: saved.name }) });
    setLandOn({ id: saved.id });
  };

  const remove = async (place: BusinessPickup) => {
    if (!await confirm({
      title: t('business_places.remove_title'),
      message: t('business_places.remove_text', { name: place.name }),
      confirmLabel: t('business_places.remove_confirm'),
      destructive: true,
    })) return;
    setSaid(null);
    setRemoving(place.id);
    try {
      await businessService.removePickup(place.id);
      places.change((now) => (now ?? []).filter((one) => one.id !== place.id));
      setSaid({ tone: 'success', text: t('business_places.removed', { name: place.name }) });
    } catch (err) {
      console.error('Place not removed:', err);
      setSaid({ tone: 'error', text: t(refusalOf(err).textKey) });
    } finally {
      setRemoving(null);
    }
  };

  return (
    <Group title={t('business_places.title')} note={!form && places.data?.length === 0 ? t('business_places.intro') : undefined}>
      {dialog}
      {places.failed ? (
        <WebErrorState compact title={t('business_places.load_error')} onRetry={places.reload} retrying={places.busy} />
      ) : !places.data ? (
        <WebSkeletonRows count={1} />
      ) : form ? (
        <PlaceForm
          key={form === 'new' ? 'new' : form.id}
          id={`place-${accountId}`}
          place={form === 'new' ? null : form}
          save={save}
          errorOf={(err) => {
            console.error('Place not saved:', err);
            // The server may have it and the answer was lost: the list says so.
            if (!(err instanceof AppError)) void places.reload();
            const { textKey, field } = refusalOf(err);
            return { field, text: t(textKey) };
          }}
          onCancel={() => setForm(null)}
        />
      ) : (
        <>
          {places.data.length > 0 && (
            <List>
              {places.data.map((place) => (
                <Row
                  key={place.id}
                  ref={place.id === landOn?.id ? landing : undefined}
                  icon="pin"
                  title={place.name}
                  detail={
                    <>
                      <span className={styles.line}>{shownAddress(place.address)}</span>
                      {place.instructions && <span className={styles.line}>{place.instructions}</span>}
                    </>
                  }
                  end={(
                    <span className={styles.rowButtons}>
                      <IconButton icon="pencil" label={t('business_places.edit', { name: place.name })} onClick={() => { setSaid(null); setForm(place); }} />
                      <IconButton icon="trash" label={t('business_places.remove', { name: place.name })} busy={removing === place.id} onClick={() => { void remove(place); }} />
                    </span>
                  )}
                />
              ))}
            </List>
          )}
          {said && <FormMessage tone={said.tone}>{said.text}</FormMessage>}
          <div className={places.data.length > 0 ? styles.after : undefined}>
            <Button wide onClick={() => { setSaid(null); setForm('new'); }}><Icon name="plus" size={18} />{t('business_places.add')}</Button>
          </div>
        </>
      )}
    </Group>
  );
}
