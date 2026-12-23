'use client';

// Web port of apps/client/src/components/CorporateRequestForm.tsx.
// Rendered by /profile/corporate when the user has no corporate membership
// and no in-flight request. Submits via corporateService.submitClientRequest,
// with one request id per submission shared with /empresas/registro (TG-273).
// Web keeps its own (inline-style) design; the fields + payload match the
// native form exactly.

import { useEffect, useRef, useState } from 'react';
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
import { requestErrorText } from '@/lib/corporateRequests';
import { useCorporateRequestDraft } from '@/lib/useCorporateRequestDraft';

// Labels are keys of the web namespace, translated where the chips render.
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

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '0.6rem 0.75rem',
  border: '1px solid var(--border-light)',
  borderRadius: '0.5rem',
  fontSize: '0.9rem',
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '0.8rem',
  fontWeight: 600,
  color: 'var(--text-tertiary)',
  marginBottom: '0.35rem',
};

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border-light)',
  borderRadius: '0.75rem',
  padding: '1.25rem',
  marginBottom: '1rem',
};

const sectionTitle: React.CSSProperties = {
  margin: '0 0 0.75rem',
  fontSize: '0.95rem',
  fontWeight: 700,
  color: 'var(--text-primary)',
};

interface Props {
  userId: string;
  /**
   * The request the server has, sent now or recovered after a lost response.
   * The page shows it and drops the stored pointer once its status card shows
   * that account (TG-273): a failed status read keeps the confirmation.
   */
  onSubmitted: (outcome: CorporateRequestOutcome) => void;
  initialError?: string;
  /** The request the page already shows (a rejected one): not recovered again. */
  shownAccountId?: string | null;
}

export default function CorporateRequestForm({ userId, onSubmitted, initialError, shownAccountId }: Props) {
  const { t } = useTranslation('web');
  // The draft belongs to the account that opened the form. The service
  // refuses to send it if the session is now another account or none.
  const [draftOwner] = useState(userId);
  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [sector, setSector] = useState('');
  const [size, setSize] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [estimatedRides, setEstimatedRides] = useState('');
  const [hoursStart, setHoursStart] = useState('');
  const [hoursEnd, setHoursEnd] = useState('');
  const [payment, setPayment] = useState<PaymentOption | ''>('');
  const [requiresInvoice, setRequiresInvoice] = useState(false);
  const [comments, setComments] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  // One send at a time: a second click before the first render reuses it.
  const inFlight = useRef<Promise<void> | null>(null);
  const onSubmittedRef = useRef(onSubmitted);
  onSubmittedRef.current = onSubmitted;
  // This form's draft: one request id for every send from it (TG-273).
  const draft = useCorporateRequestDraft(draftOwner, shownAccountId);

  // A request whose response was lost after the server committed, on this
  // route, on /empresas/registro or in another tab: hand it to the page.
  useEffect(() => {
    if (draft.recovered) onSubmittedRef.current(draft.recovered);
  }, [draft.recovered]);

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

  const handleSubmit = () => {
    if (inFlight.current) return inFlight.current;
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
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
          estimated_rides_per_month: estimatedRides.trim() ? Number(estimatedRides) : undefined,
          operating_hours_start: hoursStart.trim() || undefined,
          operating_hours_end: hoursEnd.trim() || undefined,
          preferred_payment: payment || undefined,
          requires_invoice: requiresInvoice,
          comments: comments.trim() || undefined,
        });
        // null: the form was left while it was in flight; the next mount recovers it.
        if (outcome) onSubmittedRef.current(outcome);
      } catch (err) {
        setError(requestErrorText(err, t));
      } finally {
        inFlight.current = null;
        setSubmitting(false);
      }
    })();
    inFlight.current = send;
    return send;
  };

  const Chip = ({ selected, onClick, label }: { selected: boolean; onClick: () => void; label: string }) => (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: '0.4rem 0.75rem',
        borderRadius: '0.5rem',
        border: selected ? '1.5px solid var(--primary)' : '1px solid var(--border-light)',
        background: selected ? 'var(--primary)' : 'var(--bg-card)',
        color: selected ? 'var(--on-primary)' : 'var(--text-secondary)',
        fontSize: '0.8rem',
        fontWeight: 500,
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );

  // Not offered before the stored request was looked up (TG-273).
  if (draft.checking) {
    return (
      <p style={{ marginTop: '1rem', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
        {t('corporate_request.checking')}
      </p>
    );
  }

  const shownError = error ?? (draft.corrupt ? t('corporate_request.storage_corrupt') : null);

  return (
    <div style={{ marginTop: '1rem' }}>
      {shownError && (
        <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '0.75rem', padding: '0.85rem 1rem', marginBottom: '1rem' }}>
          <p style={{ color: '#c53030', margin: 0, fontSize: '0.88rem' }}>{shownError}</p>
        </div>
      )}

      <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
        {t('corporate_form.intro', { defaultValue: 'Completa los datos de tu empresa para solicitar una cuenta corporativa. Te contactaremos en 1–2 días hábiles.' })}
      </p>

      {/* Empresa */}
      <div style={cardStyle}>
        <h3 style={sectionTitle}>{t('corporate_form.section_company', { defaultValue: 'Empresa' })}</h3>
        <label style={labelStyle}>{t('corporate_form.name_label', { defaultValue: 'Nombre comercial *' })}</label>
        <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('corporate_form.name_placeholder', { defaultValue: 'Ej: Hotel Palmares S.A.' })} />
        <div style={{ height: '0.75rem' }} />
        <label style={labelStyle}>{t('corporate_form.tax_id_label', { defaultValue: 'NIT' })}</label>
        <input style={inputStyle} value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder={t('corporate_form.optional', { defaultValue: 'Opcional' })} />

        <p style={{ ...labelStyle, marginTop: '0.85rem' }}>{t('corporate_form.sector_label', { defaultValue: 'Sector *' })}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          {SECTORS.map((s) => (
            <Chip key={s.id} selected={sector === s.id} onClick={() => setSector(s.id)} label={t(s.labelKey, { defaultValue: s.defaultLabel })} />
          ))}
        </div>

        <p style={{ ...labelStyle, marginTop: '0.85rem' }}>{t('corporate_form.size_label', { defaultValue: 'Tamaño (empleados) *' })}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          {SIZE_RANGES.map((s) => (
            <Chip key={s.id} selected={size === s.id} onClick={() => setSize(s.id)} label={s.label} />
          ))}
        </div>
      </div>

      {/* Contacto */}
      <div style={cardStyle}>
        <h3 style={sectionTitle}>{t('corporate_form.section_contact', { defaultValue: 'Contacto' })}</h3>
        <label htmlFor="contact-name" style={labelStyle}>{t('corporate_form.contact_name_label', { defaultValue: 'Nombre del responsable' })}</label>
        <input id="contact-name" maxLength={200} style={inputStyle} value={contactName} onChange={(e) => setContactName(e.target.value)} />
        <div style={{ height: '0.75rem' }} />
        <label style={labelStyle}>{t('corporate_form.phone_label', { defaultValue: 'Teléfono *' })}</label>
        <input
          style={{ ...inputStyle, ...(phoneInvalid ? { borderColor: '#c53030' } : null) }}
          type="tel"
          value={contactPhone}
          onChange={(e) => setContactPhone(e.target.value)}
          placeholder={t('phone_field.placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
          aria-invalid={phoneInvalid}
          aria-describedby={phoneInvalid ? 'corporate-phone-error' : undefined}
        />
        {phoneInvalid && (
          <p id="corporate-phone-error" style={{ margin: '0.35rem 0 0', fontSize: '0.8rem', color: '#c53030' }}>
            {t('corporate_request.phone_invalid')}
          </p>
        )}
        <div style={{ height: '0.75rem' }} />
        <label style={labelStyle}>{t('corporate_form.email_label', { defaultValue: 'Correo' })}</label>
        <input style={inputStyle} type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
      </div>

      {/* Operación */}
      <div style={cardStyle}>
        <h3 style={sectionTitle}>{t('corporate_form.section_operation', { defaultValue: 'Operación' })}</h3>
        <label style={labelStyle}>{t('corporate_form.rides_label', { defaultValue: 'Viajes estimados por mes' })}</label>
        <input style={inputStyle} type="text" inputMode="numeric" value={estimatedRides} onChange={(e) => setEstimatedRides(corporateRequestRidesText(e.target.value))} placeholder={t('corporate_form.rides_placeholder', { defaultValue: 'Ej: 200' })} />
        <p style={{ ...labelStyle, marginTop: '0.85rem' }}>{t('corporate_form.hours_label', { defaultValue: 'Horarios habituales (HH:MM)' })}</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {/* Fits the card and uses the page font (V13). */}
          <input style={{ ...inputStyle, ...TIME_INPUT_STYLE }} type="time" aria-label={t('corporate_hours_from')} value={hoursStart} onChange={(e) => setHoursStart(e.target.value)} />
          <span style={{ color: 'var(--text-tertiary)' }}>—</span>
          <input style={{ ...inputStyle, ...TIME_INPUT_STYLE }} type="time" aria-label={t('corporate_hours_to')} value={hoursEnd} onChange={(e) => setHoursEnd(e.target.value)} />
        </div>
      </div>

      {/* Pago / Facturación */}
      <div style={cardStyle}>
        <h3 style={sectionTitle}>{t('corporate_form.section_billing', { defaultValue: 'Pago / Facturación' })}</h3>
        <p style={labelStyle}>{t('corporate_form.payment_label', { defaultValue: 'Método de pago preferido' })}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          {PAYMENT_OPTIONS.map((o) => (
            <Chip key={o.id} selected={payment === o.id} onClick={() => setPayment(o.id)} label={t(o.labelKey, { defaultValue: o.defaultLabel })} />
          ))}
        </div>
        <button
          type="button"
          role="checkbox"
          aria-checked={requiresInvoice}
          onClick={() => setRequiresInvoice((v) => !v)}
          style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.85rem', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          <span style={{
            width: 20, height: 20, borderRadius: 4, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            border: requiresInvoice ? '2px solid var(--primary)' : '2px solid var(--border-light)',
            background: requiresInvoice ? 'var(--primary)' : 'transparent', color: requiresInvoice ? 'var(--on-primary)' : '#fff', fontSize: '0.7rem',
          }}>{requiresInvoice ? '✓' : ''}</span>
          <span style={{ fontSize: '0.88rem', color: 'var(--text-primary)' }}>{t('corporate_form.invoice_label', { defaultValue: 'Requiero factura mensual' })}</span>
        </button>
      </div>

      {/* Comentarios */}
      <div style={cardStyle}>
        <h3 style={sectionTitle}>{t('corporate_form.section_comments', { defaultValue: 'Comentarios' })}</h3>
        <textarea
          style={{ ...inputStyle, resize: 'vertical', minHeight: 80 }}
          value={comments}
          onChange={(e) => setComments(e.target.value)}
          placeholder={t('corporate_form.comments_placeholder', { defaultValue: 'Cualquier detalle adicional…' })}
          rows={4}
          aria-invalid={commentTooLong || undefined}
        />
        {commentTooLong && (
          <p style={{ margin: '0.35rem 0 0', fontSize: '0.8rem', color: '#c53030' }}>
            {t('corporate_request.comment_too_long', { max: CORPORATE_REQUEST_COMMENT_MAX })}
          </p>
        )}
      </div>

      {/* Readable while disabled, and it says what is missing (TG-135). */}
      <FormButton
        id="corp-request-submit"
        onClick={() => { void handleSubmit(); }}
        disabled={!canSubmit}
        busy={submitting}
        missing={submitting ? null : missing}
        style={{ borderRadius: '0.5rem', fontWeight: 700 }}
      >
        {submitting ? t('corporate_form.submitting', { defaultValue: 'Enviando…' }) : t('corporate_form.submit', { defaultValue: 'Enviar solicitud' })}
      </FormButton>
    </div>
  );
}
