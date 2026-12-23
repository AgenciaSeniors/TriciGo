// ============================================================
// TriciGo — Public B2B pre-registration form (PR-CORP-5, Gap 8)
//
// Mirror of apps/client/src/components/CorporateRequestForm.tsx but
// as a Next.js page accessible at /empresas/registro. Requires the
// user to be logged in — if not, redirect to /login with return URL.
//
// Submits via corporateService.submitClientRequest which creates a
// corporate_accounts row in status='pending'. Admin reviews it from
// the admin panel.
// ============================================================

'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CorporateRequestOutcome } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import {
  CORPORATE_REQUEST_COMMENT_MAX,
  corporateRequestCommentTooLong,
  corporateRequestRidesText,
  isValidCubanPhone,
  normalizeCubanPhone,
} from '@tricigo/utils';
import { FormButton, TIME_INPUT_STYLE } from '@/components/FormField';
import { corporateRequests, requestErrorText, requestResultKeys } from '@/lib/corporateRequests';
import { useCorporateRequestDraft } from '@/lib/useCorporateRequestDraft';
import { useSessionUserId } from '@/lib/useSessionUserId';

// Labels are keys of the web namespace (the same as the form in
// /profile/corporate), translated where the chips render.
const SECTORS = [
  { id: 'tourism', labelKey: 'corporate_form.sector_tourism', defaultLabel: 'Turismo' },
  { id: 'gastronomy', labelKey: 'corporate_form.sector_gastronomy', defaultLabel: 'Gastronomía' },
  { id: 'health', labelKey: 'corporate_form.sector_health', defaultLabel: 'Salud' },
  { id: 'education', labelKey: 'corporate_form.sector_education', defaultLabel: 'Educación' },
  { id: 'tech', labelKey: 'corporate_form.sector_tech', defaultLabel: 'Tecnología' },
  { id: 'logistics', labelKey: 'corporate_form.sector_logistics', defaultLabel: 'Logística' },
  { id: 'other', labelKey: 'corporate_form.sector_other', defaultLabel: 'Otro' },
];

const SIZE_RANGES = [
  { id: '1-10', label: '1 – 10' },
  { id: '11-50', label: '11 – 50' },
  { id: '51-200', label: '51 – 200' },
  { id: '200+', label: '200+' },
];

// No ride is paid by card (PaymentMethod has no card): a company ride is
// charged to the company's prepaid wallet, and a card only recharges it.
type PaymentOption = 'cash' | 'tricicoin' | 'mixed';

const PAYMENT_OPTIONS: Array<{ id: PaymentOption; labelKey: string; defaultLabel: string }> = [
  { id: 'cash', labelKey: 'corporate_form.payment_cash', defaultLabel: 'Efectivo' },
  { id: 'tricicoin', labelKey: 'corporate_form.payment_tricicoin', defaultLabel: 'TriciCoin' },
  { id: 'mixed', labelKey: 'corporate_form.payment_mixed', defaultLabel: 'Mixto' },
];

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '0.82rem',
  fontWeight: 600,
  color: 'var(--text-secondary)',
  marginBottom: '0.4rem',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '0.65rem 0.85rem',
  border: '1px solid var(--border-light)',
  borderRadius: '0.5rem',
  fontSize: '0.9rem',
  fontFamily: 'inherit',
  color: 'var(--text-primary)',
  background: 'var(--bg-card)',
};

function Chip({
  selected,
  onClick,
  label,
}: {
  selected: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: '0.45rem 0.85rem',
        borderRadius: '999px',
        fontSize: '0.85rem',
        fontWeight: 600,
        cursor: 'pointer',
        background: selected ? 'var(--primary)' : 'transparent',
        color: selected ? 'var(--on-primary)' : 'var(--text-primary)',
        border: `1px solid ${selected ? 'var(--primary)' : 'var(--border-light)'}`,
      }}
    >
      {label}
    </button>
  );
}

export default function EmpresasRegistroPage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  // The account signed in now, followed when the session changes (TG-273).
  const { userId, loading: sessionLoading } = useSessionUserId();
  // The draft belongs to the first account seen filling it. If the session is
  // later another account or none, it is not sent (the service checks).
  const [draftOwner, setDraftOwner] = useState<string | null>(null);
  useEffect(() => {
    if (!draftOwner && userId) setDraftOwner(userId);
  }, [draftOwner, userId]);
  const authLoading = !draftOwner;

  // Form state — same fields as CorporateRequestForm
  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [sector, setSector] = useState<string>('');
  const [size, setSize] = useState<string>('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactName, setContactName] = useState('');
  const [estimatedRides, setEstimatedRides] = useState('');
  const [hoursStart, setHoursStart] = useState('');
  const [hoursEnd, setHoursEnd] = useState('');
  const [payment, setPayment] = useState<PaymentOption | ''>('');
  const [requiresInvoice, setRequiresInvoice] = useState(false);
  const [comments, setComments] = useState('');

  const [submitting, setSubmitting] = useState(false);
  // The request as the server has it, once this page shows its confirmation.
  const [result, setResult] = useState<CorporateRequestOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One send at a time: a second click before the first render reuses it.
  const inFlight = useRef<Promise<void> | null>(null);
  // This page's draft: one request id for every send from it (TG-273). A
  // request whose response was lost after commit, here, on /profile/corporate
  // or in another tab, comes back as `recovered` before the form is offered.
  const draft = useCorporateRequestDraft(draftOwner);
  // A result is shown only to the account it belongs to, while it is signed
  // in: after another account signs in (or none), the previous one's
  // confirmation is gone and its pointer stays for it to recover (TG-273).
  const own = (o: CorporateRequestOutcome | null) => (o && o.ownerId === userId ? o : null);
  const shown = own(result) ?? own(draft.recovered);

  // The pointer is dropped only once this page shows the matching confirmation
  // (and only while its owner is signed in: corporateRequests.confirm checks).
  useEffect(() => {
    if (userId && shown) void corporateRequests.confirm(userId, shown);
  }, [userId, shown]);

  useEffect(() => {
    // Not logged in — send to /login with return URL
    if (!sessionLoading && !userId && !draftOwner) router.replace('/login?return=/empresas/registro');
  }, [sessionLoading, userId, draftOwner, router]);

  // A Cuban mobile, as the login and the fleet request ask for; sent in E.164.
  const phoneInvalid = !!contactPhone.trim() && !isValidCubanPhone(contactPhone);
  // The server caps the whole request (00791); this limit always fits in it.
  const commentTooLong = corporateRequestCommentTooLong(comments);

  // What the form still needs, said below the disabled button (TG-135).
  const missing = !name.trim()
    ? t('corporate_request.missing_name')
    : !sector
      ? t('corporate_request.missing_sector')
      : !size
        ? t('corporate_request.missing_size')
        : !contactPhone.trim()
          ? t('corporate_request.missing_phone')
          : phoneInvalid
            ? t('corporate_request.phone_invalid')
            : commentTooLong
              ? t('corporate_request.comment_too_long', { max: CORPORATE_REQUEST_COMMENT_MAX })
              : null;
  const canSubmit = missing === null && !submitting && !draft.checking && !draft.corrupt;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    // userId is the account that opened this page: the draft is that
    // person's. The service refuses to send it if the session is now another
    // account or none.
    if (!draftOwner || !canSubmit) return;
    setError(null);
    setSubmitting(true);
    const send = (async () => {
      try {
        const outcome = await draft.submit({
          name: name.trim(),
          contact_name: contactName.trim() || undefined,
          contact_phone: normalizeCubanPhone(contactPhone.trim()),
          contact_email: contactEmail.trim() || undefined,
          tax_id: taxId.trim() || undefined,
          sector,
          employees_count_range: size,
          estimated_rides_per_month: estimatedRides.trim()
            ? Number(estimatedRides)
            : undefined,
          operating_hours_start: hoursStart.trim() || undefined,
          operating_hours_end: hoursEnd.trim() || undefined,
          preferred_payment: payment || undefined,
          requires_invoice: requiresInvoice,
          comments: comments.trim() || undefined,
        });
        // null: the page was left or the account changed while it was in flight.
        if (outcome) setResult(outcome);
      } catch (err) {
        setError(requestErrorText(err, t));
      } finally {
        inFlight.current = null;
        setSubmitting(false);
      }
    })();
    inFlight.current = send;
  };

  if (authLoading || draft.checking) {
    return (
      <main
        style={{
          maxWidth: 600,
          margin: '0 auto',
          padding: '4rem 1.5rem',
          textAlign: 'center',
        }}
      >
        <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
          {t('company_signup.title', { defaultValue: 'Registra tu empresa' })}
        </h1>
        <p style={{ color: 'var(--text-secondary)' }}>
          {authLoading
            ? t('company_signup.checking_session', { defaultValue: 'Verificando sesión...' })
            : t('corporate_request.checking')}
        </p>
      </main>
    );
  }

  if (shown) {
    // What the server has, never the fields on screen (TG-273): its name and
    // its current status, and whether this send changed nothing.
    const keys = requestResultKeys(shown);
    return (
      <main
        style={{
          maxWidth: 600,
          margin: '0 auto',
          padding: '4rem 1.5rem',
          textAlign: 'center',
        }}
      >
        <div aria-hidden="true" style={{ fontSize: '3rem', marginBottom: '1rem' }}>
          {shown.status === 'rejected' ? '⚠️' : '✅'}
        </div>
        <h1
          style={{
            fontSize: '1.75rem',
            fontWeight: 800,
            marginBottom: '0.5rem',
            color: 'var(--text-primary)',
          }}
        >
          {t(keys.titleKey)}
        </h1>
        {shown.name && (
          <p style={{ color: 'var(--text-primary)', fontSize: '1rem', margin: '0 0 0.5rem' }}>
            {t('corporate_request.result_name', { name: shown.name })}
          </p>
        )}
        {keys.noteKey && (
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', lineHeight: 1.6, margin: '0 0 0.5rem' }}>
            {t(keys.noteKey)}
          </p>
        )}
        <p
          style={{
            color: 'var(--text-secondary)',
            fontSize: '1rem',
            lineHeight: 1.6,
            marginBottom: '2rem',
          }}
        >
          {t(keys.descKey)}
        </p>
        <Link
          href="/profile/corporate"
          style={{
            display: 'inline-block',
            padding: '0.75rem 1.5rem',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            borderRadius: '0.6rem',
            fontWeight: 700,
            fontSize: '0.9rem',
            textDecoration: 'none',
          }}
        >
          {t('company_signup.view_request', { defaultValue: 'Ver mi solicitud' })}
        </Link>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '3rem 1.5rem' }}>
      <h1
        style={{
          fontSize: '2rem',
          fontWeight: 800,
          marginBottom: '0.5rem',
          color: 'var(--text-primary)',
        }}
      >
        {t('company_signup.title', { defaultValue: 'Registra tu empresa' })}
      </h1>
      <p
        style={{
          color: 'var(--text-secondary)',
          fontSize: '0.95rem',
          marginBottom: '2.5rem',
          lineHeight: 1.6,
        }}
      >
        {t('company_signup.intro', { defaultValue: 'Llena este formulario para solicitar tu cuenta corporativa TriciGo. Un admin revisa cada solicitud en menos de 24 horas hábiles. Si tienes dudas antes,' })}{' '}
        <Link href="/contact" style={{ color: 'var(--primary-text)' }}>
          {t('company_signup.contact_us', { defaultValue: 'contáctanos' })}
        </Link>
        .
      </p>

      <form onSubmit={handleSubmit}>
        {/* Company name */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle} htmlFor="name">
            {t('company_signup.name_label', { defaultValue: 'Nombre de la empresa *' })}
          </label>
          <input
            id="name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder={t('company_signup.name_placeholder', { defaultValue: 'Ej: Hotel Habana Libre' })}
            style={inputStyle}
          />
        </div>

        {/* Tax ID */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle} htmlFor="taxId">
            {t('company_signup.tax_id_label', { defaultValue: 'NIT (opcional)' })}
          </label>
          <input
            id="taxId"
            type="text"
            value={taxId}
            onChange={(e) => setTaxId(e.target.value)}
            placeholder={t('company_signup.tax_id_placeholder', { defaultValue: 'Si tu empresa está registrada' })}
            style={inputStyle}
          />
        </div>

        {/* Sector chips */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle}>{t('corporate_form.sector_label', { defaultValue: 'Sector *' })}</label>
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            {SECTORS.map((s) => (
              <Chip
                key={s.id}
                selected={sector === s.id}
                onClick={() => setSector(s.id)}
                label={t(s.labelKey, { defaultValue: s.defaultLabel })}
              />
            ))}
          </div>
        </div>

        {/* Size chips */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle}>{t('company_signup.size_label', { defaultValue: 'Cantidad de empleados *' })}</label>
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            {SIZE_RANGES.map((s) => (
              <Chip
                key={s.id}
                selected={size === s.id}
                onClick={() => setSize(s.id)}
                label={s.label}
              />
            ))}
          </div>
        </div>

        <div style={{ marginBottom: '1.25rem' }}>
          <label htmlFor="contact-name" style={labelStyle}>
            {t('corporate_form.contact_name_label', { defaultValue: 'Nombre del responsable' })}
          </label>
          <input
            id="contact-name"
            maxLength={200}
            style={inputStyle}
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
        </div>

        {/* Contact phone */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle} htmlFor="phone">
            {t('company_signup.phone_label', { defaultValue: 'Teléfono de contacto *' })}
          </label>
          <input
            id="phone"
            type="tel"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
            required
            placeholder={t('phone_field.placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
            aria-invalid={phoneInvalid}
            aria-describedby={phoneInvalid ? 'phone-error' : undefined}
            style={{ ...inputStyle, ...(phoneInvalid ? { borderColor: '#c53030' } : null) }}
          />
          {phoneInvalid && (
            <p id="phone-error" style={{ margin: '0.35rem 0 0', fontSize: '0.8rem', color: '#c53030' }}>
              {t('corporate_request.phone_invalid')}
            </p>
          )}
        </div>

        {/* Contact email */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle} htmlFor="email">
            {t('company_signup.email_label', { defaultValue: 'Correo de contacto (opcional)' })}
          </label>
          <input
            id="email"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder={t('company_signup.email_placeholder', { defaultValue: 'ceo@empresa.com' })}
            style={inputStyle}
          />
        </div>

        {/* Estimated rides */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle} htmlFor="rides">
            {t('company_signup.rides_label', { defaultValue: 'Viajes estimados por mes (opcional)' })}
          </label>
          <input
            id="rides"
            type="text"
            inputMode="numeric"
            value={estimatedRides}
            onChange={(e) => setEstimatedRides(corporateRequestRidesText(e.target.value))}
            placeholder={t('company_signup.rides_placeholder', { defaultValue: 'Ej: 80' })}
            style={inputStyle}
          />
        </div>

        {/* Operating hours */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
            gap: '0.85rem',
            marginBottom: '1.25rem',
          }}
        >
          <div>
            <label style={labelStyle} htmlFor="hstart">
              {t('company_signup.hours_start_label', { defaultValue: 'Horario inicio (opcional)' })}
            </label>
            <input
              id="hstart"
              type="time"
              value={hoursStart}
              onChange={(e) => setHoursStart(e.target.value)}
              // Fits its column and uses the page font (V13): with padding and
              // width 100% but no border-box it spilled out of the card.
              style={{ ...inputStyle, ...TIME_INPUT_STYLE }}
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="hend">
              {t('company_signup.hours_end_label', { defaultValue: 'Horario fin (opcional)' })}
            </label>
            <input
              id="hend"
              type="time"
              value={hoursEnd}
              onChange={(e) => setHoursEnd(e.target.value)}
              style={{ ...inputStyle, ...TIME_INPUT_STYLE }}
            />
          </div>
        </div>

        {/* Payment chips */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label style={labelStyle}>{t('company_signup.payment_label', { defaultValue: 'Método de pago preferido (opcional)' })}</label>
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}
          >
            {PAYMENT_OPTIONS.map((p) => (
              <Chip
                key={p.id}
                selected={payment === p.id}
                onClick={() => setPayment(payment === p.id ? '' : p.id)}
                label={t(p.labelKey, { defaultValue: p.defaultLabel })}
              />
            ))}
          </div>
        </div>

        {/* Requires invoice */}
        <div style={{ marginBottom: '1.25rem' }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              cursor: 'pointer',
              fontSize: '0.9rem',
              color: 'var(--text-primary)',
            }}
          >
            <input
              type="checkbox"
              checked={requiresInvoice}
              onChange={(e) => setRequiresInvoice(e.target.checked)}
              // 20 px instead of the browser's 13 px (V13).
              style={{ width: 20, height: 20, margin: 0, flexShrink: 0, cursor: 'pointer' }}
            />
            {t('company_signup.invoice_label', { defaultValue: 'Necesito factura mensual con razón social' })}
          </label>
        </div>

        {/* Comments */}
        <div style={{ marginBottom: '1.5rem' }}>
          <label style={labelStyle} htmlFor="comments">
            {t('company_signup.comments_label', { defaultValue: 'Comentarios adicionales (opcional)' })}
          </label>
          <textarea
            id="comments"
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            placeholder={t('company_signup.comments_placeholder', { defaultValue: 'Cualquier info que nos ayude a entender tu caso' })}
            rows={4}
            aria-invalid={commentTooLong || undefined}
            style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }}
          />
          {commentTooLong && (
            <p style={{ margin: '0.35rem 0 0', fontSize: '0.8rem', color: '#c53030' }}>
              {t('corporate_request.comment_too_long', { max: CORPORATE_REQUEST_COMMENT_MAX })}
            </p>
          )}
        </div>

        {(error || draft.corrupt) && (
          <div
            style={{
              padding: '0.75rem 1rem',
              background: '#fee',
              color: '#c00',
              borderRadius: '0.5rem',
              marginBottom: '1rem',
              fontSize: '0.875rem',
            }}
          >
            {error ?? t('corporate_request.storage_corrupt')}
          </div>
        )}

        {/* Readable while disabled (V08: the faded button was 1.10:1), and it
            says what is missing. */}
        <FormButton
          id="empresas-submit"
          type="submit"
          disabled={!canSubmit}
          busy={submitting}
          missing={submitting ? null : missing}
          style={{ padding: '0.95rem', fontWeight: 700 }}
        >
          {submitting
            ? t('company_signup.submitting', { defaultValue: 'Enviando solicitud...' })
            : t('corporate_form.submit', { defaultValue: 'Enviar solicitud' })}
        </FormButton>

        <p
          style={{
            marginTop: '1.5rem',
            fontSize: '0.8rem',
            color: 'var(--text-tertiary)',
            textAlign: 'center',
          }}
        >
          {t('company_signup.consent_before', { defaultValue: 'Al enviar aceptas los' })}{' '}
          <Link href="/terms" style={{ color: 'var(--primary-text)' }}>
            {t('company_signup.consent_terms', { defaultValue: 'términos' })}
          </Link>{' '}
          {t('company_signup.consent_and', { defaultValue: 'y la' })}{' '}
          <Link href="/privacy" style={{ color: 'var(--primary-text)' }}>
            {t('company_signup.consent_privacy', { defaultValue: 'política de privacidad' })}
          </Link>
          .
        </p>
      </form>
    </main>
  );
}
