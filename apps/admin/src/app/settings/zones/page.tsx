'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Map as MapIcon } from 'lucide-react';
import { adminService } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import type { Zone } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { ActiveBadge } from '@/components/data/ActiveBadge';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { SettingsHeader } from '@/components/panel/SettingsHeader';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { useToast } from '@/components/ui/AdminToast';
import { DialogField } from '@/components/ui/DialogField';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { opsErrorMessage } from '@/lib/opsErrors';

// No 'surge' label: zone surge was dropped in 00376 and 00790 moved the last such zone to
// 'operational' (TG-138). An unknown type shows its raw value.
const TYPE: Record<string, { labelKey: string; look: string }> = {
  operational: { labelKey: 'zones.type_operational', look: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' },
  restricted: { labelKey: 'zones.type_restricted', look: 'bg-red-500/10 text-red-700 dark:text-red-400' },
};

type ZoneRow = Omit<Zone, 'boundary'>;

export default function ZonesPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const [zones, setZones] = useState<ZoneRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ZoneRow | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingToggle, setPendingToggle] = useState<ZoneRow | null>(null);
  const formId = useId();
  const beginRequest = useRequestGuard();

  const fetchZones = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const data = await adminService.getZones();
      if (isLatest()) setZones(data);
    } catch (err) {
      if (isLatest()) setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginRequest]);

  useEffect(() => { void fetchZones(); }, [fetchZones]);

  function startEdit(zone: ZoneRow) {
    setEditing(zone);
    setName(zone.name);
    setNameError('');
    setSaveError(null);
  }

  async function handleSave() {
    if (!editing || saving) return;
    const next = name.trim();
    if (!next) {
      setNameError(t('zones.error_name'));
      return;
    }
    // Not touched (a stored «Centro » is not a change), or it says the same as before.
    if (name === editing.name || next === editing.name) {
      setEditing(null);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await adminService.updateZone(editing.id, { name: next });
      // The table stays on screen while it is read again, so it says what was just saved.
      setZones((prev) => prev.map((z) => (z.id === editing.id ? { ...z, name: next } : z)));
      setEditing(null);
      showToast('success', t('common.changes_saved'));
      void fetchZones();
    } catch (err) {
      setSaveError(opsErrorMessage(err, t));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(zone: ZoneRow) {
    try {
      await adminService.updateZone(zone.id, { is_active: !zone.is_active });
      // A read still on its way is from before this change.
      beginRequest();
      setLoading(false);
      setZones((prev) => prev.map((z) => z.id === zone.id ? { ...z, is_active: !zone.is_active } : z));
      setPendingToggle(null);
    } catch (err) {
      // The question stays open: the same button tries again.
      showToast('error', opsErrorMessage(err, t));
    }
  }

  const columns: DataColumn<ZoneRow>[] = useMemo(() => [
    { id: 'name', header: t('zones.col_name'), primary: true, cell: (z) => <span className="font-medium">{z.name}</span> },
    {
      id: 'type',
      header: t('zones.col_type'),
      cell: (z) => (
        <span className={`inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-2xs font-medium ${TYPE[z.type]?.look ?? 'bg-surface-sunken text-ink-muted'}`}>
          {TYPE[z.type] ? t(TYPE[z.type]!.labelKey) : z.type}
        </span>
      ),
    },
    { id: 'active', header: t('zones.col_active'), cell: (z) => <ActiveBadge active={z.is_active} /> },
  ], [t]);

  return (
    <div>
      <SettingsHeader title={t('zones.title')} description={t('zones.map_note')} />

      <DataTable<ZoneRow>
        columns={columns}
        rows={zones}
        keyField="id"
        // Only the first read: after a save the table stays while it is read again (TG-155).
        loading={loading && zones.length === 0}
        error={error}
        onRetry={() => void fetchZones()}
        empty={{ icon: MapIcon, title: t('zones.no_zones') }}
        rowActions={[
          { label: t('common.edit'), onClick: startEdit, ariaLabel: (z) => `${t('common.edit')} ${z.name}` },
          { label: t('common.deactivate'), visible: (z) => z.is_active, onClick: setPendingToggle, ariaLabel: (z) => `${t('common.deactivate')} ${z.name}` },
          { label: t('common.activate'), visible: (z) => !z.is_active, onClick: setPendingToggle, ariaLabel: (z) => `${t('common.activate')} ${z.name}` },
        ]}
      />

      <AdminDialog
        open={!!editing}
        title={t('zones.edit_title', { name: editing?.name ?? '' })}
        onClose={() => setEditing(null)}
        busy={saving}
        actions={
          <>
            <DialogButton onClick={() => setEditing(null)} disabled={saving}>{t('common.cancel')}</DialogButton>
            <DialogButton tone="primary" type="submit" form={formId} disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </DialogButton>
          </>
        }
      >
        <form id={formId} noValidate onSubmit={(e) => { e.preventDefault(); void handleSave(); }} className="flex flex-col gap-3">
          <DialogField
            label={t('zones.col_name')}
            value={name}
            error={nameError}
            onChange={(value) => { setName(value); setNameError(''); setSaveError(null); }}
            disabled={saving}
          />
          {saveError && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{saveError}</p>}
        </form>
      </AdminDialog>

      <AdminConfirmModal
        open={!!pendingToggle}
        title={pendingToggle
          ? t(pendingToggle.is_active ? 'zones.deactivate_title' : 'zones.activate_title', { name: pendingToggle.name })
          : ''}
        message={pendingToggle ? t(pendingToggle.is_active ? 'zones.deactivate_confirm' : 'zones.activate_confirm') : ''}
        confirmLabel={t(pendingToggle?.is_active ? 'common.deactivate' : 'common.activate')}
        variant={pendingToggle?.is_active ? 'danger' : 'default'}
        onConfirm={() => (pendingToggle ? toggleActive(pendingToggle) : undefined)}
        onCancel={() => setPendingToggle(null)}
      />
    </div>
  );
}
