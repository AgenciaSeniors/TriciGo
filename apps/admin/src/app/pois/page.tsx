'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageTitle } from '@/components/panel/PageTitle';
import { MapPin, Plus, Lock, Unlock, EyeOff, Eye } from 'lucide-react';
import { poiService, TRICIGO_CATEGORIES } from '@tricigo/api';
import type { Poi, PoiInput, TriciGoCategory, PoiSource } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage, usablePosition } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { formatAdminDate } from '@/lib/formatDate';
import { POI_CATEGORY_LABEL, POI_SOURCE_LABEL, geoInputValue, labelFor, municipalityLabel } from '@/lib/labels';
import { usePanelRole } from '@/lib/panelRole';
import { canOpenPanelPath } from '@tricigo/utils/adminPanelAccess';
import { usePanelCan } from '@/lib/usePanelCan';

const PAGE_SIZE = 50;

const SOURCES: PoiSource[] = ['admin', 'osm', 'overture', 'foursquare', 'merged'];

/** A place without a point yet: it used to start on central Havana, and one saved without changing it stayed there (TG-33). */
type PoiForm = Omit<PoiInput, 'latitude' | 'longitude'> & { _editingId: number | null; latitude: number | null; longitude: number | null };

/** What is in the box of a coordinate; null while it is empty or not a number yet. */
const coordinate = (text: string) => {
  const value = parseFloat(text);
  return Number.isFinite(value) ? value : null;
};

const emptyForm: PoiForm = {
  _editingId: null,
  name: '',
  tricigo_category: 'other',
  latitude: null,
  longitude: null,
  address: '',
  municipality: '',
  province: '',
  phone: '',
  website: '',
  hours: '',
};

export default function PoisAdminPage() {
  const { t } = useTranslation('admin');
  const { role } = usePanelRole();
  const { showToast } = useToast();
  const { can } = usePanelCan();
  const canAct = can('pois.act');

  const [pois, setPois] = useState<Poi[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  // Filters
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<TriciGoCategory | 'all'>('all');
  const [source, setSource] = useState<PoiSource | 'all'>('all');
  const [onlyAdmin, setOnlyAdmin] = useState(false);
  const [onlyActive, setOnlyActive] = useState(true);

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);

  // Confirm modals
  const [deactivateTarget, setDeactivateTarget] = useState<Poi | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<Poi | null>(null);

  // Even a callback retained by a table column must refresh the current filters.
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    // Retire the old read immediately, including during the search debounce.
    const timer = setTimeout(async () => {
      try {
        const result = await poiService.list(page, { search, category, source, onlyAdmin, onlyActive });
        if (!current) return;
        // The RPC returns the count on each row. An empty later page has no
        // count, so check page one before claiming the whole list is empty.
        if (page > 0 && result.rows.length === 0) {
          setPage(0);
          return;
        }
        setPois(result.rows);
        setTotal(result.total);
      } catch (err) {
        if (!current) return;
        setPois([]);
        setTotal(0);
        setError(getErrorMessage(err));
      }
      setLoading(false);
    }, search ? 300 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [page, search, category, source, onlyAdmin, onlyActive, revision]);

  const filtered = !!search || category !== 'all' || source !== 'all' || onlyAdmin || !onlyActive;
  const clearFilters = () => {
    setPage(0);
    setSearch('');
    setCategory('all');
    setSource('all');
    setOnlyAdmin(false);
    setOnlyActive(true);
  };

  // Counts the openings of the form: a late answer only touches the one it was sent from.
  const opening = useRef(0);
  const openForm = (next: typeof form) => {
    opening.current += 1;
    setForm(next);
    setSaving(false);
    setShowForm(true);
  };
  const closeForm = () => setShowForm(false);
  const openCreate = () => openForm({ ...emptyForm });

  const openEdit = (poi: Poi) => {
    openForm({
      _editingId: poi.id,
      name: poi.name,
      tricigo_category: (poi.tricigo_category ?? 'other') as TriciGoCategory,
      latitude: poi.latitude,
      longitude: poi.longitude,
      address: poi.address ?? '',
      municipality: poi.municipality ?? '',
      province: poi.province ?? '',
      phone: poi.phone ?? '',
      website: poi.website ?? '',
      hours: poi.hours ?? '',
    });
  };

  const handleSave = async () => {
    if (saving) return;
    if (!form.name.trim()) {
      showToast('error', 'El nombre es obligatorio.');
      return;
    }
    const point = usablePosition(form.latitude, form.longitude);
    if (!point) {
      showToast('error', 'Escribe la latitud y la longitud del lugar.');
      return;
    }
    const sentFrom = opening.current;
    setSaving(true);
    try {
      const payload: PoiInput = {
        name: form.name,
        tricigo_category: form.tricigo_category,
        ...point,
        address: form.address || null,
        municipality: form.municipality || null,
        province: form.province || null,
        phone: form.phone || null,
        website: form.website || null,
        hours: form.hours || null,
      };
      if (form._editingId) {
        await poiService.update(form._editingId, payload);
        showToast('success', 'POI actualizado');
      } else {
        await poiService.create(payload);
        showToast('success', 'POI creado');
      }
      if (opening.current === sentFrom) closeForm();
      // Not waited for: the form of another place can be opened meanwhile.
      refresh();
    } catch (err) {
      // The window stays with what was typed, to try again.
      showToast('error', getErrorMessage(err));
    } finally {
      if (opening.current === sentFrom) setSaving(false);
    }
  };

  const handleDeactivate = async (poi: Poi) => {
    try {
      await poiService.deactivate(poi.id);
      showToast('success', 'POI desactivado');
      setDeactivateTarget(null);
      refresh();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    }
  };

  const handleActivate = useCallback(async (poi: Poi) => {
    try {
      await poiService.activate(poi.id);
      showToast('success', 'POI activado');
      refresh();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    }
  }, [refresh, showToast]);

  const handleUnlock = async (poi: Poi) => {
    try {
      await poiService.unlock(poi.id);
      showToast('success', 'Lugar desbloqueado. La próxima actualización automática lo refrescará.');
      setUnlockTarget(null);
      refresh();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    }
  };

  const columns = useMemo<DataColumn<Poi>[]>(() => [
    {
      id: 'name',
      header: 'Nombre',
      cell: (p) => (
        <div className="flex flex-col">
          <span className="font-semibold text-ink">{p.name}</span>
          {p.address && (
            <span className="text-xs text-ink-muted truncate max-w-md">{p.address}</span>
          )}
        </div>
      ),
    },
    {
      id: 'category',
      header: 'Categoría',
      cell: (p) => p.tricigo_category ? (
        <span className="px-2 py-0.5 rounded text-xs bg-surface-sunken text-ink-muted">
          {labelFor(t, POI_CATEGORY_LABEL, p.tricigo_category)}
        </span>
      ) : <span className="text-xs text-ink-subtle">—</span>,
    },
    {
      id: 'municipality',
      header: 'Municipio',
      cell: (p) => municipalityLabel(t, p.municipality),
    },
    {
      id: 'source',
      header: 'Fuente',
      cell: (p) => (
        <span className={
          'px-2 py-0.5 rounded text-xs ' +
          (p.source === 'admin'      ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-200' :
           p.source === 'osm'        ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-200' :
           p.source === 'overture'   ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-200' :
           p.source === 'foursquare' ? 'bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-200' :
                                       'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-200')
        }>
          {labelFor(t, POI_SOURCE_LABEL, p.source)}
        </span>
      ),
    },
    {
      id: 'flags',
      header: 'Estado',
      cell: (p) => (
        <div className="flex flex-wrap gap-1">
          {p.is_admin && (
            <span title="La actualización automática no lo cambia" className="px-1.5 py-0.5 rounded text-10 font-semibold bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300">
              EDITADO
            </span>
          )}
          {!p.is_active && (
            <span className="px-1.5 py-0.5 rounded text-10 font-semibold bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300">
              CERRADO
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'updated_at',
      header: 'Actualizado',
      cell: (p) => <span className="text-xs text-ink-muted">{formatAdminDate(p.updated_at)}</span>,
    },
    {
      id: 'actions',
      header: '',
      cell: (p) => (
        <div className="flex flex-wrap items-center gap-1 justify-end">
          {canAct && (
            <>
              <button
                onClick={() => openEdit(p)}
                className="text-xs px-2 py-1 rounded hover:bg-surface-sunken"
              >
                Editar
              </button>
              {!p.is_active && (
                <button
                  onClick={() => handleActivate(p)}
                  title="Reactivar"
                  className="p-1.5 rounded hover:bg-green-50 dark:hover:bg-green-900/20 text-green-600 dark:text-green-400"
                >
                  <Eye size={14} />
                </button>
              )}
              {p.is_admin && p.source !== 'admin' && (
                <button
                  onClick={() => setUnlockTarget(p)}
                  title="Desbloquear: la próxima actualización automática puede cambiarlo"
                  className="p-1.5 rounded hover:bg-blue-50 dark:hover:bg-blue-900/20 text-blue-600 dark:text-blue-400"
                >
                  <Unlock size={14} />
                </button>
              )}
              {/* Deactivating hides the place from every search: named, and apart from "Editar" (TG-140). */}
              <ActionsMenu
                compact
                label={t('common.more_actions')}
                items={p.is_active
                  ? [{ key: 'deactivate', label: t('pois.deactivate'), icon: <EyeOff size={14} />, tone: 'danger' as const, onSelect: () => setDeactivateTarget(p) }]
                  : []}
              />
            </>
          )}
          {!p.is_admin && (
            <span title="La actualización automática puede cambiar este lugar" className="p-1.5 text-ink-subtle">
              <Lock size={14} />
            </span>
          )}
        </div>
      ),
    },
  ], [canAct, handleActivate, t]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <PageTitle eyebrow={t('panel_texts.eyebrow_pois')}>{t('sidebar.pois')}</PageTitle>
          <p className="text-sm text-ink-muted mt-1">
            {!loading && !error && <>{t('pois.result', { count: total, formatted: total.toLocaleString() })} </>}
            {t('pois.edit_hint')}
          </p>
        </div>
        {role && canOpenPanelPath(role, '/pois/submissions') && <Link href="/pois/submissions" className="text-sm text-primary-700 hover:underline">{t('records.submissions')}</Link>}
        {canAct && (
          <button
            onClick={openCreate}
            className="flex items-center gap-2 px-4 py-2 bg-primary-500 hover:bg-primary-600 text-white rounded-lg font-medium"
          >
            <Plus size={16} /> Agregar POI
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="admin-card p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-[repeat(auto-fit,minmax(min(100%,max(9rem,20%)),1fr))] gap-3">
          <input
            type="search"
            placeholder="Buscar por nombre..."
            value={search}
            onChange={(e) => { setPage(0); setSearch(e.target.value); }}
            className="px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
          />
          <select
            value={category}
            onChange={(e) => { setPage(0); setCategory(e.target.value as TriciGoCategory | 'all'); }}
            className="px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
          >
            <option value="all">Todas las categorías</option>
            {TRICIGO_CATEGORIES.map((c) => (
              <option key={c} value={c}>{labelFor(t, POI_CATEGORY_LABEL, c)}</option>
            ))}
          </select>
          <select
            value={source}
            onChange={(e) => { setPage(0); setSource(e.target.value as PoiSource | 'all'); }}
            className="px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
          >
            <option value="all">Todas las fuentes</option>
            {SOURCES.map((s) => (
              <option key={s} value={s}>{labelFor(t, POI_SOURCE_LABEL, s)}</option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyAdmin}
                onChange={(e) => { setPage(0); setOnlyAdmin(e.target.checked); }}
              />
              Solo editados por el equipo
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyActive}
                onChange={(e) => { setPage(0); setOnlyActive(e.target.checked); }}
              />
              Solo activos
            </label>
          </div>
        </div>
      </div>

      {/* Table */}
      <DataTable
        rows={pois}
        columns={columns}
        loading={loading}
        error={error}
        onRetry={refresh}
        keyField="id"
        filtered={filtered}
        onClearFilters={clearFilters}
        empty={{ icon: MapPin, title: t('pois.empty') }}
      />

      {/* Pagination. It stays while the next page loads: the button keeps its place and the focus. */}
      {!error && total > PAGE_SIZE && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <button
            onClick={() => setPage(Math.max(0, page - 1))}
            disabled={loading || page === 0}
            className="px-3 py-1.5 rounded border border-line disabled:opacity-50"
          >
            Anterior
          </button>
          <span className="text-ink-muted">Página {page + 1} de {totalPages}</span>
          <button
            onClick={() => setPage(Math.min(totalPages - 1, page + 1))}
            disabled={loading || page >= totalPages - 1}
            className="px-3 py-1.5 rounded border border-line disabled:opacity-50"
          >
            Siguiente
          </button>
        </div>
      )}

      {/* Form modal */}
      <AdminDialog
        open={canAct && showForm}
        size="xl"
        title={form._editingId ? 'Editar POI' : 'Agregar POI'}
        onClose={closeForm}
        busy={saving}
        closeButton
        actions={
          <>
            <DialogButton onClick={closeForm} disabled={saving}>{t('common.cancel')}</DialogButton>
            <DialogButton tone="primary" onClick={handleSave} disabled={saving || !form.name.trim()}>
              {saving ? 'Guardando...' : (form._editingId ? 'Guardar' : 'Crear')}
            </DialogButton>
          </>
        }
      >
        <fieldset disabled={saving} className="grid min-w-0 grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1">Nombre *</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="ej. Paladar Las Margaritas"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Categoría *</label>
            <select
              value={form.tricigo_category}
              onChange={(e) => setForm({ ...form, tricigo_category: e.target.value as TriciGoCategory })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
            >
              {TRICIGO_CATEGORIES.map((c) => (
                <option key={c} value={c}>{labelFor(t, POI_CATEGORY_LABEL, c)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Municipio</label>
            <input
              type="text"
              value={geoInputValue('municipality', form.municipality)}
              onChange={(e) => setForm({ ...form, municipality: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="ej. Centro Habana"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Latitud *</label>
            <input
              type="number"
              step="0.000001"
              value={form.latitude ?? ''}
              onChange={(e) => setForm({ ...form, latitude: coordinate(e.target.value) })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Longitud *</label>
            <input
              type="number"
              step="0.000001"
              value={form.longitude ?? ''}
              onChange={(e) => setForm({ ...form, longitude: coordinate(e.target.value) })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm font-mono"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1">Dirección</label>
            <input
              type="text"
              value={form.address ?? ''}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="ej. Calle 23 e/ M y N"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Provincia</label>
            <input
              type="text"
              value={geoInputValue('province', form.province)}
              onChange={(e) => setForm({ ...form, province: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="ej. La Habana"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Teléfono</label>
            <input
              type="tel"
              value={form.phone ?? ''}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="+5378334501"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Sitio web</label>
            <input
              type="url"
              value={form.website ?? ''}
              onChange={(e) => setForm({ ...form, website: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="https://ejemplo.com"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Horarios</label>
            <input
              type="text"
              value={form.hours ?? ''}
              onChange={(e) => setForm({ ...form, hours: e.target.value })}
              className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-md text-sm"
              placeholder="ej. Mo-Su 12:00-23:00"
            />
          </div>
        </fieldset>
      </AdminDialog>

      {canAct && (
        <>
          {/* Confirm: deactivate */}
          <AdminConfirmModal
            open={deactivateTarget !== null}
            title="Desactivar POI"
            message={`¿Confirmas desactivar "${deactivateTarget?.name}"? Dejará de aparecer en búsquedas hasta que lo reactives.`}
            confirmLabel="Desactivar"
            variant="danger"
            onConfirm={() => deactivateTarget && handleDeactivate(deactivateTarget)}
            onCancel={() => setDeactivateTarget(null)}
          />

          {/* Confirm: unlock */}
          <AdminConfirmModal
            open={unlockTarget !== null}
            title="Desbloquear POI"
            message={`Si desbloqueas "${unlockTarget?.name}", el próximo sync mensual podrá sobrescribir tus ediciones con los datos de OSM/Overture/Foursquare. ¿Confirmas?`}
            confirmLabel="Desbloquear"
            variant="warning"
            onConfirm={() => unlockTarget && handleUnlock(unlockTarget)}
            onCancel={() => setUnlockTarget(null)}
          />
        </>
      )}
    </div>
  );
}
