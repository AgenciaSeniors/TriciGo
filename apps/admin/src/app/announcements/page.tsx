'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Megaphone, Plus, X } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { announcementService, notificationService, PushBatchError } from '@tricigo/api';
import type { HomeAnnouncement } from '@tricigo/api';
import { ANNOUNCEMENT_CTA_TARGETS, getErrorMessage, isValidAnnouncementCta } from '@tricigo/utils';
import { havanaLocalToUtcIso, utcIsoToHavanaLocal } from '@tricigo/utils/date';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { NotifyAllModal } from '@/components/ui/NotifyAllModal';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { contentWindow } from '@/lib/contentWindow';
import { formatAdminDate } from '@/lib/formatDate';

type FormState = {
  title_es: string;
  body_es: string;
  image_url: string;
  cta_label_es: string;
  cta_url: string;
  is_active: boolean;
  starts_at: string;
  ends_at: string;
  priority: number;
  notify_on_publish: boolean;
};

const emptyForm: FormState = {
  title_es: '',
  body_es: '',
  image_url: '',
  cta_label_es: '',
  cta_url: '',
  is_active: false,
  starts_at: '',
  ends_at: '',
  priority: 0,
  notify_on_publish: false,
};

const PAGE_SIZE = 20;

// The datetime-local fields are Havana wall-clock time, whatever the browser's time zone.
// Before, the form showed the stored UTC time and saved what it showed in the browser's zone,
// so every untouched save moved the date 4-5 hours later.
function isoToInput(iso: string | null): string {
  if (!iso) return '';
  return utcIsoToHavanaLocal(iso);
}

/** Null when empty or not 'YYYY-MM-DDTHH:mm' (havanaLocalToUtcIso throws on anything else). */
function inputToIso(value: string): string | null {
  if (!value) return null;
  try {
    return havanaLocalToUtcIso(value);
  } catch {
    return null;
  }
}

/** The name of a place on the list; an older destination has none. */
function ctaTargetName(url: string): string | undefined {
  return ANNOUNCEMENT_CTA_TARGETS.find((target) => target.value === url)?.labelEs;
}

/** A push to everyone only makes sense for an announcement the apps are showing. */
function canAnnounce(a: HomeAnnouncement): boolean {
  return a.is_active && contentWindow(a.starts_at, a.ends_at) === 'open';
}

export default function AnnouncementsAdminPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();

  const [items, setItems] = useState<HomeAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  // As it was when the editor opened: what the form did not change is not sent.
  const [editing, setEditing] = useState<HomeAnnouncement | null>(null);
  const [form, setForm] = useState<FormState>({ ...emptyForm });
  const [sort, setSort] = useState<SortState | null>({ columnId: 'created_at', direction: 'desc' });
  const [deleteModalId, setDeleteModalId] = useState<string | null>(null);
  // The announcement whose push is waiting for confirmation, from "Notificar ahora" or after activating.
  const [notifyTarget, setNotifyTarget] = useState<{ item: HomeAnnouncement; justPublished: boolean } | null>(null);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await announcementService.getAll(page, PAGE_SIZE);
      setItems(data);
    } catch (err) {
      setItems([]);
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, t]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const resetForm = () => {
    setForm({ ...emptyForm });
    setEditing(null);
    setShowForm(false);
  };

  // "Notificar al publicar" does not send by itself: activating opens the same confirmation as
  // "Notificar ahora", with how many people it reaches.
  const offerNotifyOnPublish = (a: HomeAnnouncement) => {
    if (!a.is_active || !a.notify_on_publish || a.notified_at) return;
    if (canAnnounce(a)) {
      setNotifyTarget({ item: a, justPublished: true });
    } else if (contentWindow(a.starts_at, a.ends_at) === 'upcoming') {
      showToast('warning', t('audience_confirm.starts_later', {
        defaultValue: 'Todavía no empieza, así que ahora no se avisa a nadie. Desde el {{when}} puedes hacerlo con «Notificar ahora».',
        when: formatAdminDate(a.starts_at),
      }), 8000);
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    if (!form.title_es.trim()) {
      showToast('error', t('announcements.error_title_required', { defaultValue: 'El título es obligatorio' }));
      return;
    }
    // Block a second activation even before React renders the disabled controls.
    savingRef.current = true;
    setSaving(true);
    try {
      // The editor has no city field, so an edit never sends city_id: sending null made a
      // city announcement global, and copying the old city would undo a change made
      // meanwhile (TG-174). Only a new announcement is created for all cities.
      const base = {
        title_es: form.title_es.trim(),
        body_es: form.body_es.trim() || null,
        image_url: form.image_url.trim() || null,
        is_active: form.is_active,
        starts_at: inputToIso(form.starts_at),
        ends_at: inputToIso(form.ends_at),
        priority: Number.isFinite(form.priority) ? form.priority : 0,
        notify_on_publish: form.notify_on_publish,
      };
      const label = { cta_label_es: form.cta_label_es.trim() || null };
      const destination = { cta_url: form.cta_url || null };
      if (editing) {
        // The button is sent only if this edit changed it: a destination saved before the list
        // (an outside link, another route) stays exactly as it was (TG-142, decision D14).
        const updates = {
          ...base,
          ...(form.cta_label_es !== (editing.cta_label_es ?? '') ? label : {}),
          ...(form.cta_url !== (editing.cta_url ?? '') ? destination : {}),
        };
        await announcementService.update(editing.id, updates);
        showToast('success', t('announcements.toast_updated', { defaultValue: 'Anuncio actualizado' }));
        const listed = items.find((i) => i.id === editing.id) ?? editing;
        offerNotifyOnPublish({ ...listed, ...updates });
      } else {
        const created = await announcementService.create({
          ...base, ...label, ...destination, city_id: null, notified_at: null,
        });
        showToast('success', t('announcements.toast_created', { defaultValue: 'Anuncio creado' }));
        offerNotifyOnPublish(created);
      }
      resetForm();
      await loadItems();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleEdit = (a: HomeAnnouncement) => {
    setForm({
      title_es: a.title_es,
      body_es: a.body_es ?? '',
      image_url: a.image_url ?? '',
      cta_label_es: a.cta_label_es ?? '',
      cta_url: a.cta_url ?? '',
      is_active: a.is_active,
      starts_at: isoToInput(a.starts_at),
      ends_at: isoToInput(a.ends_at),
      priority: a.priority,
      notify_on_publish: a.notify_on_publish,
    });
    setEditing(a);
    setShowForm(true);
  };

  const handleDelete = async (id: string) => {
    try {
      await announcementService.remove(id);
      showToast('success', t('announcements.toast_deleted', { defaultValue: 'Anuncio eliminado' }));
      await loadItems();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    }
  };

  const handleNotify = async (a: HomeAnnouncement) => {
    // Again: it can end while the dialog is open.
    if (!canAnnounce(a)) {
      setNotifyTarget(null);
      showToast('warning', t('audience_confirm.ended_meanwhile', {
        defaultValue: 'Terminó mientras confirmabas, así que no se avisó a nadie.',
      }), 8000);
      return;
    }
    try {
      const { targeted } = await notificationService.broadcastToActiveUsers({
        title: a.title_es,
        body: a.body_es ?? '',
        contentType: 'announcement',
        contentId: a.id,
      });
      // Stamp notified_at so publishing again does not offer it. The push already went out: a failed
      // stamp must not show as a failed send, which would invite sending it twice.
      await announcementService.update(a.id, { notified_at: new Date().toISOString() }).catch((err: unknown) => {
        console.warn('[notify] could not stamp notified_at:', getErrorMessage(err));
      });
      showToast(
        'success',
        targeted > 0
          ? t('announcements.toast_notified', {
              defaultValue: 'Notificación enviada a {{count}} usuarios',
              count: targeted,
            })
          : t('announcements.toast_notified_none', {
              defaultValue: 'No hay usuarios activos con notificaciones habilitadas.',
            }),
      );
      setNotifyTarget(null);
    } catch (err) {
      showToast(
        'error',
        err instanceof PushBatchError
          ? t('notifications.partial_send_error', { sent: err.sent, targeted: err.targeted })
          : err instanceof Error
            ? err.message
            : t('announcements.notify_error', { defaultValue: 'No pudimos enviar la notificación.' }),
      );
    }
  };

  const handleToggleActive = async (a: HomeAnnouncement) => {
    try {
      await announcementService.setActive(a.id, !a.is_active);
      showToast('success', a.is_active
        ? t('announcements.toast_deactivated', { defaultValue: 'Anuncio desactivado' })
        : t('announcements.toast_activated', { defaultValue: 'Anuncio activado' }),
      );
      // Activating (was inactive) is a "publish" event → maybe offer the push.
      if (!a.is_active) offerNotifyOnPublish({ ...a, is_active: true });
      await loadItems();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    }
  };

  const sortedItems = useMemo(() => {
    if (!sort) return items;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof HomeAnnouncement;
    return [...items].sort((a, b) => {
      const av = a[key] as unknown;
      const bv = b[key] as unknown;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }, [items, sort]);

  const columns: DataColumn<HomeAnnouncement>[] = useMemo(
    () => [
      {
        id: 'title_es',
        header: t('announcements.col_title', { defaultValue: 'Título' }),
        cell: (a) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-ink">
              {a.title_es || t('announcements.no_title', { defaultValue: '(sin título)' })}
            </span>
            {a.cta_url && (
              <span className="truncate text-[11px] text-ink-muted">{ctaTargetName(a.cta_url) ?? a.cta_url}</span>
            )}
          </span>
        ),
        primary: true,
        sortKey: 'title_es',
      },
      {
        id: 'is_active',
        header: t('announcements.col_status', { defaultValue: 'Estado' }),
        cell: (a) =>
          a.is_active ? (
            <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              {t('announcements.status_active', { defaultValue: 'Activo' })}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] font-medium text-ink-muted">
              {t('announcements.status_inactive', { defaultValue: 'Inactivo' })}
            </span>
          ),
        width: '120px',
      },
      {
        id: 'priority',
        header: t('announcements.col_priority', { defaultValue: 'Prioridad' }),
        cell: (a) => <span className="font-mono text-ink-muted">{a.priority}</span>,
        width: '100px',
        sortKey: 'priority',
        hideBelow: 'md',
      },
      {
        id: 'window',
        header: t('announcements.col_window', { defaultValue: 'Ventana' }),
        cell: (a) => (
          <span className="text-[11px] text-ink-muted">
            {a.starts_at ? formatAdminDate(a.starts_at) : '—'}
            <span className="mx-1 text-ink-subtle">→</span>
            {a.ends_at ? formatAdminDate(a.ends_at) : '∞'}
          </span>
        ),
        hideBelow: 'lg',
      },
      {
        id: 'created_at',
        header: t('announcements.col_created', { defaultValue: 'Creado' }),
        cell: (a) => <span className="text-ink-muted">{formatAdminDate(a.created_at)}</span>,
        hideBelow: 'lg',
        sortKey: 'created_at',
        width: '170px',
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('announcements.page_eyebrow', { defaultValue: 'Contenido · home cards' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('announcements.title', { defaultValue: 'Anuncios' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('announcements.page_description', { defaultValue: 'Cards destacadas que aparecen en el home del cliente entre Promos y Novedades.' })}
          </p>
        </div>
        {!showForm && !saving && (
          <button
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-[12.5px] font-medium text-surface transition-opacity hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('announcements.new', { defaultValue: 'Nuevo anuncio' })}
          </button>
        )}
      </div>

      {showForm && (
        <div aria-busy={saving} className="admin-card p-5 animate-fade-in">
          <div className="mb-3 flex items-center justify-between">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
              {editing
                ? t('announcements.editing', { defaultValue: 'Editando anuncio' })
                : t('announcements.new', { defaultValue: 'Nuevo anuncio' })}
            </p>
            <button
              disabled={saving}
              onClick={resetForm}
              className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunken hover:text-ink"
              aria-label={t('announcements.close', { defaultValue: 'Cerrar' })}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <fieldset disabled={saving} className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
            <Field label={t('announcements.field_title', { defaultValue: 'Título' })}>
              <input
                value={form.title_es}
                onChange={(e) => setForm({ ...form, title_es: e.target.value })}
                placeholder={t('announcements.placeholder_title', { defaultValue: 'Carnaval de La Habana' })}
                className={inputCls}
              />
            </Field>
            <Field label={t('announcements.field_image', { defaultValue: 'Imagen (URL)' })}>
              <input
                value={form.image_url}
                onChange={(e) => setForm({ ...form, image_url: e.target.value })}
                placeholder="https://…"
                className={inputCls}
              />
            </Field>
            <Field label={t('announcements.field_body', { defaultValue: 'Cuerpo' })}>
              <textarea
                rows={3}
                value={form.body_es}
                onChange={(e) => setForm({ ...form, body_es: e.target.value })}
                placeholder={t('announcements.placeholder_body', { defaultValue: 'Tarifa especial todo el fin de semana…' })}
                className={textareaCls}
              />
            </Field>
            <Field label={t('announcements.field_cta_label', { defaultValue: 'Etiqueta del botón' })}>
              <input
                value={form.cta_label_es}
                onChange={(e) => setForm({ ...form, cta_label_es: e.target.value })}
                placeholder={t('announcements.placeholder_cta_label', { defaultValue: 'Ver más' })}
                className={inputCls}
              />
            </Field>
            <Field label={t('announcements.field_cta_url', { defaultValue: 'Destino del botón' })}>
              <select
                value={form.cta_url}
                onChange={(e) => setForm({ ...form, cta_url: e.target.value })}
                className={inputCls}
              >
                <option value="">{t('announcements.cta_none')}</option>
                {ANNOUNCEMENT_CTA_TARGETS.map((target) => (
                  <option key={target.value} value={target.value}>
                    {target.labelEs}
                  </option>
                ))}
                {editing?.cta_url && !ctaTargetName(editing.cta_url) && (
                  <option value={editing.cta_url}>
                    {t('announcements.cta_current', { url: editing.cta_url })}
                  </option>
                )}
              </select>
              {!isValidAnnouncementCta(form.cta_url) && (
                <span className="text-[11px] text-red-600 dark:text-red-400">
                  {t('announcements.cta_url_invalid')}
                </span>
              )}
            </Field>
            <Field label={t('announcements.field_priority', { defaultValue: 'Prioridad (mayor = primero)' })}>
              <input
                type="number"
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                className={inputCls}
              />
            </Field>
            <Field label={t('announcements.field_starts', { defaultValue: 'Inicio (hora de Cuba, opcional)' })}>
              <input
                type="datetime-local"
                value={form.starts_at}
                onChange={(e) => setForm({ ...form, starts_at: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t('announcements.field_ends', { defaultValue: 'Fin (hora de Cuba, opcional)' })}>
              <input
                type="datetime-local"
                value={form.ends_at}
                onChange={(e) => setForm({ ...form, ends_at: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t('announcements.field_active', { defaultValue: 'Activo' })}>
              <label className="inline-flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="h-4 w-4 rounded border-line"
                />
                {t('announcements.active_help', { defaultValue: 'Visible en el home' })}
              </label>
            </Field>
            <Field label={t('announcements.field_notify_on_publish', { defaultValue: 'Notificar al publicar' })}>
              <label className="inline-flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={form.notify_on_publish}
                  onChange={(e) => setForm({ ...form, notify_on_publish: e.target.checked })}
                  className="h-4 w-4 rounded border-line"
                />
                {t('announcements.notify_on_publish_help', { defaultValue: 'Al activarlo te dice a cuántas personas llega y te pide confirmar' })}
              </label>
            </Field>
          </fieldset>

          <div className="mt-4 flex justify-end gap-2">
            <button
              disabled={saving}
              onClick={resetForm}
              className="rounded-full border border-line bg-surface px-4 py-1.5 text-[12.5px] font-medium text-ink hover:bg-surface-sunken"
            >
              {t('announcements.cancel', { defaultValue: 'Cancelar' })}
            </button>
            <button
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-full bg-ink px-4 py-1.5 text-[12.5px] font-medium text-surface transition-opacity hover:opacity-90"
            >
              {t('announcements.save', { defaultValue: 'Guardar' })}
            </button>
          </div>
        </div>
      )}

      <DataTable<HomeAnnouncement>
        columns={columns}
        rows={sortedItems}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void loadItems()}
        empty={{
          icon: Megaphone,
          title: t('announcements.empty_title', { defaultValue: 'Sin anuncios' }),
          body: t('announcements.empty_body', { defaultValue: 'Crea el primero para destacarlo en el home del cliente.' }),
          action: saving ? undefined : {
            label: t('announcements.new', { defaultValue: 'Nuevo anuncio' }),
            onClick: () => {
              resetForm();
              setShowForm(true);
            },
          },
        }}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore: items.length === PAGE_SIZE }}
        onPaginationChange={(next) => setPage(next.page)}
        rowActions={saving ? [] : [
          { label: t('announcements.action_edit', { defaultValue: 'Editar' }), onClick: (a) => handleEdit(a) },
          {
            label: t('announcements.action_activate', { defaultValue: 'Activar' }),
            visible: (a) => !a.is_active,
            onClick: (a) => void handleToggleActive(a),
          },
          {
            label: t('announcements.action_deactivate', { defaultValue: 'Desactivar' }),
            visible: (a) => a.is_active,
            onClick: (a) => void handleToggleActive(a),
          },
          {
            label: t('announcements.action_notify', { defaultValue: 'Notificar ahora' }),
            visible: canAnnounce,
            onClick: (a) => setNotifyTarget({ item: a, justPublished: false }),
          },
          {
            label: t('announcements.action_delete', { defaultValue: 'Eliminar' }),
            tone: 'danger',
            onClick: (a) => setDeleteModalId(a.id),
          },
        ]}
      />

      <AdminConfirmModal
        open={!!deleteModalId}
        title={t('announcements.delete_title', { defaultValue: 'Eliminar anuncio' })}
        message={t('announcements.delete_confirm', { defaultValue: 'Esta acción no se puede deshacer.' })}
        variant="danger"
        onConfirm={async () => {
          if (deleteModalId) {
            await handleDelete(deleteModalId);
            setDeleteModalId(null);
          }
        }}
        onCancel={() => setDeleteModalId(null)}
      />

      <NotifyAllModal
        notice={
          notifyTarget && {
            title: notifyTarget.item.title_es,
            body: notifyTarget.item.body_es,
          }
        }
        justPublished={notifyTarget?.justPublished ?? false}
        onConfirm={async () => {
          if (notifyTarget) await handleNotify(notifyTarget.item);
        }}
        onCancel={() => setNotifyTarget(null)}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">{label}</span>
      {children}
    </label>
  );
}

const inputCls =
  'h-9 rounded-lg border border-line bg-surface px-2.5 text-[13px] text-ink focus:border-primary-500 focus:outline-none';
const textareaCls =
  'rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink focus:border-primary-500 focus:outline-none';
