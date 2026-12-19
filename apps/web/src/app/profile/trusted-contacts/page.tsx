'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getSupabaseClient, trustedContactService } from '@tricigo/api';
import { isValidContactPhone, normalizeContactPhone, formatPhoneForDisplay } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import type { TrustedContact } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { WebEmptyState } from '@/components/WebEmptyState';
import { redirectToLogin } from '@/lib/loginReturn';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FieldError, FormButton, FormMessage } from '@/components/FormField';

const MAX_CONTACTS = 5;

export default function TrustedContactsPage() {
  const { t } = useTranslation();
  const { t: tw } = useTranslation('web');
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add form state
  const [showForm, setShowForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRelationship, setNewRelationship] = useState('');
  const [newIsEmergency, setNewIsEmergency] = useState(false);
  const [adding, setAdding] = useState(false);
  // Errors next to what failed, and the delete question, not alert() / confirm() (TG-135).
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { confirm, dialog } = useConfirmDialog();

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setAuthLoading(false);
    });
  }, []);

  const loadContacts = useCallback(async () => {
    if (!userId) return;
    try {
      const data = await trustedContactService.getContacts(userId);
      setContacts(data);
    } catch (err) {
      // Only show error if we have NO contacts loaded (initial load failure)
      if (contacts.length === 0) {
        setError(err instanceof Error ? err.message : t('web.unknown_error', { defaultValue: 'Error desconocido' }));
      }
      // If contacts exist, silently fail reload — data is already displayed
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (userId) loadContacts();
  }, [userId, loadContacts]);

  const handleToggleAutoShare = async (contact: TrustedContact) => {
    setActionError(null);
    try {
      const updated = await trustedContactService.updateContact(contact.id, {
        auto_share: !contact.auto_share,
      });
      setContacts((prev) => prev.map((c) => (c.id === contact.id ? updated : c)));
    } catch {
      setActionError(t('web.update_contact_error', { defaultValue: 'No se pudo actualizar el contacto' }));
    }
  };

  const handleToggleEmergency = async (contact: TrustedContact) => {
    setActionError(null);
    try {
      const updated = await trustedContactService.updateContact(contact.id, {
        is_emergency: !contact.is_emergency,
      });
      setContacts((prev) => prev.map((c) => (c.id === contact.id ? updated : c)));
    } catch {
      setActionError(t('web.update_contact_error', { defaultValue: 'No se pudo actualizar el contacto' }));
    }
  };

  const handleDelete = async (contact: TrustedContact) => {
    const ok = await confirm({
      title: t('web.delete_contact_confirm', { defaultValue: '¿Eliminar a {{name}}?', name: contact.name }),
      confirmLabel: t('delete', { defaultValue: 'Eliminar' }),
      destructive: true,
    });
    if (!ok) return;
    setActionError(null);
    try {
      await trustedContactService.deleteContact(contact.id);
      setContacts((prev) => prev.filter((c) => c.id !== contact.id));
    } catch {
      setActionError(t('web.delete_contact_error', { defaultValue: 'No se pudo eliminar el contacto' }));
    }
  };

  const handleAdd = async () => {
    if (!userId || !newName.trim() || !newPhone.trim()) return;
    // A trusted contact must be SMS-reachable for SOS; validate the phone
    // before insert (without it the web let you save an unreachable contact the
    // SOS broadcast can't text).
    // The error goes under its field: before, it showed at the top of the page,
    // in the box that offers to reload the list.
    const phoneProblem = isValidContactPhone(newPhone) ? null : t('errors.contact_phone_invalid');
    // Email is optional; when provided it must be valid (trip updates go to
    // email instead of SMS). Empty = SMS fallback.
    const emailProblem = newEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())
      ? t('web.invalid_email', { defaultValue: 'Ingresa un correo válido.' })
      : null;
    setPhoneError(phoneProblem);
    setEmailError(emailProblem);
    if (phoneProblem || emailProblem) {
      document.getElementById(phoneProblem ? 'tc-phone' : 'tc-email')?.focus();
      return;
    }
    setAdding(true);
    setFormError(null);
    try {
      await trustedContactService.addContact({
        user_id: userId,
        name: newName.trim(),
        // E.164: D7 can't deliver raw local 8-digit numbers.
        phone: normalizeContactPhone(newPhone),
        email: newEmail.trim(),
        relationship: newRelationship.trim(),
        auto_share: true,
        is_emergency: newIsEmergency,
      });
      setNewName('');
      setNewPhone('');
      setNewEmail('');
      setNewRelationship('');
      setNewIsEmergency(false);
      setShowForm(false);
      await loadContacts();
    } catch (err: any) {
      console.error('Error adding trusted contact:', err);
      if (err?.message === 'Maximum contacts reached') {
        setFormError(t('web.max_contacts_reached', { defaultValue: 'Has alcanzado el máximo de {{max}} contactos.', max: MAX_CONTACTS }));
      } else if (err?.message?.includes('duplicate')) {
        setPhoneError(t('web.duplicate_contact', { defaultValue: 'Este contacto ya existe. Verifica el número de teléfono.' }));
      } else {
        setFormError(t('web.add_contact_error', { defaultValue: 'Error al agregar contacto: {{error}}', error: err?.message || t('web.unknown_error', { defaultValue: 'Error desconocido' }) }));
      }
    } finally {
      setAdding(false);
    }
  };

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    redirectToLogin(router);
    return null;
  }

  return (
    <main style={{ maxWidth: 600, margin: '0 auto', padding: '2rem 1rem', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem' }}>
        <Link href="/profile" aria-label={t('web.back_to_profile')} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('web.trusted_contacts', { defaultValue: 'Contactos de confianza' })}</h1>
      </div>

      <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '1.5rem', lineHeight: 1.5 }}>
        {t('web.trusted_contacts_desc')}
      </p>

      {dialog}
      {actionError && <div style={{ marginBottom: '1rem' }}><FormMessage tone="error">{actionError}</FormMessage></div>}

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '0.75rem', padding: '1rem', marginBottom: '1rem' }}>
          <p style={{ color: '#c53030', margin: 0, fontSize: '0.9rem' }}>{error}</p>
          <button onClick={() => { setError(null); loadContacts(); }} style={{ marginTop: '0.5rem', color: 'var(--primary-text)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}>
            {t('retry', { defaultValue: 'Reintentar' })}
          </button>
        </div>
      )}

      {/* Contact List */}
      {loading ? (
        <WebSkeletonList count={3} />
      ) : contacts.length === 0 ? (
        <WebEmptyState
          icon="👥"
          title={t('web.no_trusted_contacts', { defaultValue: 'No tienes contactos de confianza aún' })}
          description={t('web.trusted_contacts_hint')}
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {contacts.map((contact) => (
            <div key={contact.id} style={{
              background: 'var(--bg-card)',
              borderRadius: '1rem',
              border: '1px solid var(--border-light)',
              padding: '1.25rem',
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontWeight: 600, fontSize: '0.95rem', color: 'var(--text-primary)' }}>{contact.name}</span>
                    {contact.is_emergency && (
                      <span style={{ background: '#e53e3e', color: '#fff', fontSize: '0.7rem', fontWeight: 600, padding: '0.15rem 0.5rem', borderRadius: '999px' }}>
                        {t('web.emergency', { defaultValue: 'Emergencia' })}
                      </span>
                    )}
                  </div>
                  <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{formatPhoneForDisplay(contact.phone)}</p>
                  {contact.relationship && (
                    <p style={{ margin: '0.15rem 0 0', fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>{contact.relationship}</p>
                  )}
                </div>
                <button type="button" onClick={() => { void handleDelete(contact); }} aria-label={t('web.delete_contact_label', { name: contact.name })} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0.25rem', minWidth: 44, minHeight: 44, color: 'var(--text-tertiary)' }}>
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                  </svg>
                </button>
              </div>

              {/* Toggles */}
              <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-light)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {/* Auto-share toggle */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('web.auto_share_trip', { defaultValue: 'Compartir viaje automáticamente' })}</span>
                  <label style={{ position: 'relative', display: 'inline-block', width: 44, height: 24 }}>
                    <input type="checkbox" role="switch" checked={contact.auto_share} onChange={() => handleToggleAutoShare(contact)} aria-label={t('web.auto_share_trip', { defaultValue: 'Compartir viaje automáticamente' })} style={{ opacity: 0, width: 0, height: 0 }} />
                    <span style={{ position: 'absolute', cursor: 'pointer', inset: 0, borderRadius: 24, background: contact.auto_share ? 'var(--primary)' : 'var(--switch-off)', transition: 'background 0.2s' }}>
                      <span style={{ position: 'absolute', height: 18, width: 18, left: contact.auto_share ? 22 : 3, bottom: 3, background: '#fff', borderRadius: '50%', transition: 'left 0.2s' }} />
                    </span>
                  </label>
                </div>
                {/* Emergency toggle */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('web.mark_emergency', { defaultValue: 'Contacto de emergencia' })}</span>
                  <label style={{ position: 'relative', display: 'inline-block', width: 44, height: 24 }}>
                    <input type="checkbox" role="switch" checked={contact.is_emergency} onChange={() => handleToggleEmergency(contact)} aria-label={t('web.mark_emergency', { defaultValue: 'Contacto de emergencia' })} style={{ opacity: 0, width: 0, height: 0 }} />
                    <span style={{ position: 'absolute', cursor: 'pointer', inset: 0, borderRadius: 24, background: contact.is_emergency ? '#e53e3e' : 'var(--switch-off)', transition: 'background 0.2s' }}>
                      <span style={{ position: 'absolute', height: 18, width: 18, left: contact.is_emergency ? 22 : 3, bottom: 3, background: '#fff', borderRadius: '50%', transition: 'left 0.2s' }} />
                    </span>
                  </label>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Contact Button / Form */}
      {!showForm && contacts.length < MAX_CONTACTS && (
        <button
          onClick={() => setShowForm(true)}
          style={{
            display: 'block', width: '100%', marginTop: '1.5rem', padding: '0.875rem',
            background: 'transparent', color: 'var(--primary-text)', border: '1px solid var(--primary)',
            borderRadius: '0.75rem', fontSize: '0.95rem', fontWeight: 600, cursor: 'pointer',
          }}
        >
          {t('web.add_contact', { defaultValue: '+ Agregar contacto' })}
        </button>
      )}

      {contacts.length >= MAX_CONTACTS && (
        <p style={{ textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.85rem', marginTop: '1rem' }}>
          {t('web.max_contacts_reached', { defaultValue: 'Has alcanzado el máximo de {{max}} contactos.', max: MAX_CONTACTS })}
        </p>
      )}

      {showForm && (
        <div style={{
          marginTop: '1.5rem', background: 'var(--bg-card)', borderRadius: '1rem',
          border: '1px solid var(--border-light)', padding: '1.5rem',
        }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 1rem' }}>{t('web.new_contact', { defaultValue: 'Nuevo contacto' })}</h3>

          <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="tc-name" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>{t('web.name', { defaultValue: 'Nombre' })}</label>
            <input
              id="tc-name"
              type="text" value={newName} onChange={(e) => setNewName(e.target.value)}
              placeholder="Juan Pérez"
              style={{
                width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border)',
                fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-primary)', boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="tc-phone" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>{t('web.phone', { defaultValue: 'Teléfono' })}</label>
            <input
              id="tc-phone" aria-describedby={phoneError ? 'tc-phone-hint tc-phone-error' : 'tc-phone-hint'}
              aria-invalid={phoneError ? true : undefined}
              type="tel" value={newPhone} onChange={(e) => { setNewPhone(e.target.value); setPhoneError(null); }}
              placeholder={tw('phone_field.placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
              style={{
                width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border)',
                fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-primary)', boxSizing: 'border-box',
              }}
            />
            <p id="tc-phone-hint" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0', lineHeight: 1.4 }}>
              {t('trusted_contacts.phone_abroad_hint')}
            </p>
            {phoneError && <FieldError id="tc-phone-error">{phoneError}</FieldError>}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="tc-email" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>{t('web.email_optional', { defaultValue: 'Correo (opcional)' })}</label>
            <input
              id="tc-email"
              aria-describedby={emailError ? 'tc-email-error' : undefined}
              aria-invalid={emailError ? true : undefined}
              type="email" value={newEmail} onChange={(e) => { setNewEmail(e.target.value); setEmailError(null); }}
              placeholder={tw('trusted_contacts.email_placeholder', { defaultValue: 'ejemplo@correo.com' })}
              autoCapitalize="none"
              style={{
                width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border)',
                fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-primary)', boxSizing: 'border-box',
              }}
            />
            {emailError && <FieldError id="tc-email-error">{emailError}</FieldError>}
          </div>

          <div style={{ marginBottom: '1.25rem' }}>
            <label htmlFor="tc-relationship" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>{t('web.relationship', { defaultValue: 'Relación' })}</label>
            <input
              id="tc-relationship"
              type="text" value={newRelationship} onChange={(e) => setNewRelationship(e.target.value)}
              placeholder={t('web.relationship_placeholder', { defaultValue: 'Familiar, Amigo...' })}
              style={{
                width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border)',
                fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-primary)', boxSizing: 'border-box',
              }}
            />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={newIsEmergency}
              onChange={(e) => setNewIsEmergency(e.target.checked)}
              style={{ width: 18, height: 18, accentColor: '#e53e3e' }}
            />
            <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>{t('web.mark_emergency', { defaultValue: 'Contacto de emergencia' })}</span>
          </label>

          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
            <button
              type="button"
              onClick={() => { setShowForm(false); setNewName(''); setNewPhone(''); setNewEmail(''); setNewRelationship(''); setNewIsEmergency(false); setPhoneError(null); setEmailError(null); setFormError(null); }}
              style={{
                flex: 1, minHeight: 44, padding: '0.75rem', background: 'transparent', color: 'var(--text-secondary)',
                border: '1px solid var(--border)', borderRadius: '0.5rem', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer',
              }}
            >
              {t('cancel', { defaultValue: 'Cancelar' })}
            </button>
            <div style={{ flex: 1 }}>
              <FormButton
                id="tc-add"
                onClick={() => { void handleAdd(); }}
                disabled={adding || !newName.trim() || !newPhone.trim()}
                busy={adding}
                missing={adding ? null : !newName.trim()
                  ? t('web.contact_missing_name', { defaultValue: 'Escribe el nombre para agregar.' })
                  : !newPhone.trim()
                    ? t('web.contact_missing_phone', { defaultValue: 'Escribe el teléfono para agregar.' })
                    : null}
                style={{ borderRadius: '0.5rem', fontSize: '0.9rem', padding: '0.75rem' }}
              >
                {adding ? t('web.adding', { defaultValue: 'Agregando...' }) : t('web.add', { defaultValue: 'Agregar' })}
              </FormButton>
            </div>
          </div>
          {formError && <FormMessage tone="error">{formError}</FormMessage>}
        </div>
      )}
    </main>
  );
}
