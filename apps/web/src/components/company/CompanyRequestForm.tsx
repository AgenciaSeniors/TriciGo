'use client';

// The request of a company account: the only form of /empresas/registro and
// of /profile/corporate (TG-17; each had its own copy). One request id per
// draft, shared by both pages (TG-273).

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { CorporateRequestOutcome } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { CORPORATE_REQUEST_COMMENT_MAX, CORPORATE_REQUEST_RIDES_MAX, corporateRequestCommentTooLong, corporateRequestRidesText, corporateRequestRidesTooMany, isValidCubanPhone, normalizeCubanPhone } from '@tricigo/utils';
import { FormButton, FormMessage } from '@/components/FormField';
import { Choices } from '@/components/ui/Choice';
import { CheckField, FieldPair, Fields, TextArea, TextField } from '@/components/ui/Field';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { WebSkeletonFields } from '@/components/WebSkeleton';
import { requestErrorText } from '@/lib/corporateRequests';
import type { useCorporateRequestDraft } from '@/lib/useCorporateRequestDraft';

const SECTORS = ['tourism', 'gastronomy', 'health', 'education', 'tech', 'logistics', 'other'] as const;
const SIZES = ['1-10', '11-50', '51-200', '200+'] as const;
// No ride is paid by card (PaymentMethod has no card): a company ride is
// charged to the company's prepaid wallet, and a card only recharges it.
const PAYMENTS = ['cash', 'tricicoin', 'mixed'] as const;

const EMPTY = {
  name: '', taxId: '', sector: null as (typeof SECTORS)[number] | null, size: null as (typeof SIZES)[number] | null,
  contact: '', phone: '', email: '', rides: '', hoursStart: '', hoursEnd: '',
  payment: null as (typeof PAYMENTS)[number] | null, invoice: false, comments: '',
};

/** Who is signed in now, for the account that was filling the form. */
export type DraftSession = 'own' | 'other' | 'none';
export const draftSession = (owner: string | null, userId: string | null): DraftSession =>
  (userId === owner ? 'own' : userId ? 'other' : 'none');

export function CompanyRequestForm({ draft, session, onSubmitted, children }: {
  draft: ReturnType<typeof useCorporateRequestDraft>;
  /**
   * Unless it is 'own', nothing of what was typed is on the page (a tax
   * number, a phone, an e-mail). It is kept here, and shown again when the
   * account that typed it signs in.
   */
  session: DraftSession;
  /** The request the server has. Not called when the page was left or the account changed while it was in flight. */
  onSubmitted: (outcome: CorporateRequestOutcome) => void;
  /** Under the button. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('web');
  const [form, setForm] = useState(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One send at a time: a second click before the first render does nothing.
  const inFlight = useRef(false);
  const set = (part: Partial<typeof EMPTY>) => setForm((now) => ({ ...now, ...part }));

  // A Cuban mobile, as the login and the fleet request ask for; sent in E.164.
  const phoneInvalid = !!form.phone.trim() && !isValidCubanPhone(form.phone);
  const emailInvalid = !!form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  // The server caps the whole request (00791); this limit always fits in it.
  const commentTooLong = corporateRequestCommentTooLong(form.comments);
  // Whole rides, as the server keeps them (00796): the field keeps only the digits, so «1.500» is 1500 (TG-251).
  const rides = form.rides ? Number(form.rides) : undefined;
  const ridesTooMany = corporateRequestRidesTooMany(form.rides) ? t('corporate_request.rides_too_many', { max: CORPORATE_REQUEST_RIDES_MAX.toLocaleString('en-US') }) : null;
  // What the form still needs, said below the disabled button (TG-135).
  const missing = !form.name.trim()
    ? t('corporate_request.missing_name')
    : !form.sector
      ? t('corporate_request.missing_sector')
      : !form.size
        ? t('corporate_request.missing_size')
        : !form.phone.trim()
          ? t('corporate_request.missing_phone')
          : phoneInvalid
            ? t('corporate_request.phone_invalid')
            : emailInvalid
              ? t('common:web.invalid_email')
              : ridesTooMany ?? (commentTooLong
                ? t('corporate_request.comment_too_long', { max: CORPORATE_REQUEST_COMMENT_MAX })
                : null);
  const canSubmit = missing === null && !draft.corrupt;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current || !canSubmit || !form.sector || !form.size) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      // The service refuses to send it if the session is now another account or none.
      const outcome = await draft.submit({
        name: form.name.trim(),
        contact_name: form.contact.trim() || undefined,
        contact_phone: normalizeCubanPhone(form.phone.trim()),
        contact_email: form.email.trim() || undefined,
        tax_id: form.taxId.trim() || undefined,
        sector: form.sector,
        employees_count_range: form.size,
        estimated_rides_per_month: rides,
        operating_hours_start: form.hoursStart || undefined,
        operating_hours_end: form.hoursEnd || undefined,
        preferred_payment: form.payment ?? undefined,
        requires_invoice: form.invoice,
        comments: form.comments.trim() || undefined,
      });
      if (outcome) onSubmitted(outcome);
    } catch (err) {
      setError(requestErrorText(err, t));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  if (session !== 'own') {
    return (
      <div role="status" className={styles.pageNotice}>
        <Card padded><p className={styles.text}>{t(session === 'other' ? 'corporate_request.draft_other_account' : 'corporate_request.draft_signed_out')}</p></Card>
      </div>
    );
  }

  // Not offered before the stored request was looked up (TG-273).
  if (draft.checking) {
    return (
      <>
        <p role="status" className={`${styles.text} ${styles.pageNotice}`}>{t('corporate_request.checking')}</p>
        <Card padded><WebSkeletonFields count={4} /></Card>
      </>
    );
  }

  const shownError = error ?? (draft.corrupt ? t('corporate_request.storage_corrupt') : null);
  return (
    <form noValidate onSubmit={(e) => { void submit(e); }}>
      <Group title={t('corporate_form.section_company')}>
        <Card padded>
          <Fields>
            <TextField id="name" label={t('company_signup.name_label')} type="text" autoComplete="organization" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={t('company_signup.name_placeholder')} />
            <TextField id="taxId" label={t('company_signup.tax_id_label')} type="text" autoComplete="off" value={form.taxId} onChange={(e) => set({ taxId: e.target.value })} placeholder={t('company_signup.tax_id_placeholder')} />
            <Choices
              label={t('corporate_form.sector_label')}
              options={SECTORS.map((value) => ({ value, label: t(`corporate_form.sector_${value}`) }))}
              value={form.sector}
              onChange={(sector) => set({ sector })}
            />
            <Choices
              label={t('company_signup.size_label')}
              options={SIZES.map((value) => ({ value, label: value.replace('-', ' – ') }))}
              value={form.size}
              onChange={(size) => set({ size })}
            />
          </Fields>
        </Card>
      </Group>

      <Group title={t('corporate_form.section_contact')}>
        <Card padded>
          <Fields>
            <TextField id="contact-name" label={t('corporate_form.contact_name_label')} type="text" autoComplete="name" maxLength={200} value={form.contact} onChange={(e) => set({ contact: e.target.value })} />
            <TextField
              id="phone"
              label={t('company_signup.phone_label')}
              type="tel"
              autoComplete="tel"
              value={form.phone}
              onChange={(e) => set({ phone: e.target.value })}
              placeholder={t('phone_field.placeholder')}
              error={phoneInvalid ? t('corporate_request.phone_invalid') : null}
            />
            <TextField id="email" label={t('company_signup.email_label')} type="email" autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder={t('company_signup.email_placeholder')} error={emailInvalid ? t('common:web.invalid_email') : null} />
          </Fields>
        </Card>
      </Group>

      <Group title={t('corporate_form.section_operation')}>
        <Card padded>
          <Fields>
            <TextField id="rides" label={t('company_signup.rides_label')} type="text" inputMode="numeric" value={form.rides} onChange={(e) => set({ rides: corporateRequestRidesText(e.target.value) })} placeholder={t('company_signup.rides_placeholder')} error={ridesTooMany} />
            <FieldPair>
              <TextField id="hstart" label={t('company_signup.hours_start_label')} type="time" value={form.hoursStart} onChange={(e) => set({ hoursStart: e.target.value })} />
              <TextField id="hend" label={t('company_signup.hours_end_label')} type="time" value={form.hoursEnd} onChange={(e) => set({ hoursEnd: e.target.value })} />
            </FieldPair>
            <Choices
              label={t('company_signup.payment_label')}
              options={PAYMENTS.map((value) => ({ value, label: t(`corporate_form.payment_${value}`) }))}
              value={form.payment}
              onChange={(payment) => set({ payment: payment === form.payment ? null : payment })}
            />
            <CheckField id="invoice" label={t('company_signup.invoice_label')} checked={form.invoice} onChange={(invoice) => set({ invoice })} />
            <TextArea
              id="comments"
              label={t('company_signup.comments_label')}
              value={form.comments}
              onChange={(e) => set({ comments: e.target.value })}
              placeholder={t('company_signup.comments_placeholder')}
              error={commentTooLong ? t('corporate_request.comment_too_long', { max: CORPORATE_REQUEST_COMMENT_MAX }) : null}
            />
          </Fields>
        </Card>
      </Group>

      <div className={styles.pageEnd}>
        <Fields>
          {shownError && <FormMessage tone="error">{shownError}</FormMessage>}
          <FormButton id="company-request-submit" type="submit" disabled={!canSubmit} busy={submitting} missing={missing}>
            {t(submitting ? 'company_signup.submitting' : 'corporate_form.submit')}
          </FormButton>
          {children}
        </Fields>
      </div>
    </form>
  );
}
