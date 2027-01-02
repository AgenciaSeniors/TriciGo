// ============================================================
// TriciGo — Corporate request form (Phase 3)
// Used by /profile/corporate when the user has no corporate
// membership and no in-flight request. Submits via
// corporateService.submitClientRequest, with one request id per submission
// kept in AsyncStorage (TG-273): a retry after a lost response, a restart or a
// remount sends the same id, and a request that already committed is shown as
// sent instead of offered again.
// ============================================================

import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, Alert } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { useAuthStore } from '@/stores/auth.store';
import {
  CORPORATE_REQUEST_KEY_CONFLICT,
  CORPORATE_REQUEST_KEY_CORRUPT,
  CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE,
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
  CORPORATE_REQUEST_SESSION_CHANGED,
  type CorporatePreferredPayment,
  type CorporateRequestOutcome,
} from '@tricigo/api';
import { useCorporateRequestDraft } from '@/lib/useCorporateRequestDraft';
import {
  CORPORATE_REQUEST_COMMENT_MAX,
  CORPORATE_REQUEST_RIDES_MAX,
  corporateRequestCommentTooLong,
  corporateRequestRidesText,
  corporateRequestRidesTooMany,
  getErrorMessage,
  isValidCubanPhone,
  normalizeCubanPhone,
} from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';

// The id is what goes to the server; the label is shown in the app's language.
const SECTORS = [
  { id: 'tourism', labelKey: 'corporate.sector_tourism', defaultLabel: 'Turismo' },
  { id: 'gastronomy', labelKey: 'corporate.sector_gastronomy', defaultLabel: 'Gastronomía' },
  { id: 'health', labelKey: 'corporate.sector_health', defaultLabel: 'Salud' },
  { id: 'education', labelKey: 'corporate.sector_education', defaultLabel: 'Educación' },
  { id: 'tech', labelKey: 'corporate.sector_tech', defaultLabel: 'Tecnología' },
  { id: 'logistics', labelKey: 'corporate.sector_logistics', defaultLabel: 'Logística' },
  { id: 'other', labelKey: 'corporate.sector_other', defaultLabel: 'Otro' },
];

const SIZE_RANGES = [
  { id: '1-10', label: '1 – 10' },
  { id: '11-50', label: '11 – 50' },
  { id: '51-200', label: '51 – 200' },
  { id: '200+', label: '200+' },
];

// No card option: a company ride always bills the company's corporate_cash
// wallet (00625), so "card" was never a way to pay (TG-134).
const PAYMENT_OPTIONS: Array<{ id: CorporatePreferredPayment; labelKey: string; defaultLabel: string }> = [
  { id: 'cash', labelKey: 'payment.cash', defaultLabel: 'Efectivo' },
  { id: 'tricicoin', labelKey: 'payment.tricicoin', defaultLabel: 'TriciCoin' },
  { id: 'mixed', labelKey: 'payment.mixed', defaultLabel: 'Mixto' },
];

interface Props {
  /**
   * The request the server has, sent now or recovered after a lost response.
   * The screen shows it and drops the stored pointer once its status card
   * shows that account (TG-273): a failed status read keeps the confirmation.
   */
  onSubmitted: (outcome: CorporateRequestOutcome) => void;
  initialError?: string;
  /** The request the screen already shows (a rejected one): not recovered again. */
  shownAccountId?: string | null;
}

export default function CorporateRequestForm({ onSubmitted, initialError, shownAccountId }: Props) {
  const { t } = useTranslation('rider');
  const userId = useAuthStore((s) => s.user?.id);
  // The draft belongs to the first account seen filling it. If the session is
  // later another account or none, it is not sent (the service checks the
  // live session too, and the server checks it against auth.uid()).
  const [draftOwner, setDraftOwner] = useState(userId);
  useEffect(() => {
    if (!draftOwner && userId) setDraftOwner(userId);
  }, [draftOwner, userId]);

  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [sector, setSector] = useState<string>('');
  const [size, setSize] = useState<string>('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [estimatedRides, setEstimatedRides] = useState('');
  const [hoursStart, setHoursStart] = useState('');
  const [hoursEnd, setHoursEnd] = useState('');
  const [payment, setPayment] = useState<CorporatePreferredPayment | ''>('');
  const [requiresInvoice, setRequiresInvoice] = useState(false);
  const [comments, setComments] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // One send at a time: a second tap before the first render reuses it.
  const inFlight = useRef<Promise<void> | null>(null);
  const onSubmittedRef = useRef(onSubmitted);
  onSubmittedRef.current = onSubmitted;
  // This form's draft: one request id for every send from it (TG-273).
  const draft = useCorporateRequestDraft(draftOwner, shownAccountId);

  // A result goes to the screen only while its owner is the signed-in account
  // (TG-273): a late answer or a recovery of a previous account is dropped and
  // its pointer stays for that account.
  const deliver = (outcome: CorporateRequestOutcome) => {
    if (outcome.ownerId === useAuthStore.getState().user?.id) onSubmittedRef.current(outcome);
  };

  // A request whose response was lost after the server committed: hand it to
  // the screen instead of offering the form again.
  useEffect(() => {
    if (draft.recovered) deliver(draft.recovered);
  }, [draft.recovered]);

  // The server caps the whole request (00791); this limit always fits in it.
  const commentTooLong = corporateRequestCommentTooLong(comments);
  const ridesTooMany = corporateRequestRidesTooMany(estimatedRides);
  // Same rule as the web forms (#1401): a Cuban mobile, sent in E.164 (TG-134).
  const phoneInvalid = !!contactPhone.trim() && !isValidCubanPhone(contactPhone);
  const canSubmit =
    !!name.trim() &&
    !!contactPhone.trim() &&
    !phoneInvalid &&
    !commentTooLong &&
    !ridesTooMany &&
    !!sector &&
    !!size &&
    !submitting &&
    !draft.checking &&
    !draft.corrupt;
  const sessionChangedText = t('corporate.form_session_changed');

  const handleSubmit = () => {
    if (inFlight.current) return inFlight.current;
    if (!canSubmit || !draftOwner) return;
    if (userId !== draftOwner) {
      Alert.alert(t('common.error', { defaultValue: 'Error' }), sessionChangedText);
      return;
    }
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
          estimated_rides_per_month: estimatedRides.trim() ? Number(estimatedRides) : undefined,
          operating_hours_start: hoursStart.trim() || undefined,
          operating_hours_end: hoursEnd.trim() || undefined,
          preferred_payment: payment || undefined,
          requires_invoice: requiresInvoice,
          comments: comments.trim() || undefined,
        });
        // null: the form was left while it was in flight; the next mount recovers it.
        if (outcome) deliver(outcome);
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        Alert.alert(
          t('common.error', { defaultValue: 'Error' }),
          code === CORPORATE_REQUEST_SESSION_CHANGED
            ? sessionChangedText
            : code === CORPORATE_REQUEST_KEY_STORAGE_FAILED
              ? t('corporate.form_storage_failed')
              : code === CORPORATE_REQUEST_KEY_CORRUPT
                ? t('corporate.form_storage_corrupt')
              : code === CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE
                ? t('corporate.form_lock_unavailable')
              : code === CORPORATE_REQUEST_KEY_CONFLICT
                ? t('corporate.form_request_changed')
                : getErrorMessage(err),
        );
      } finally {
        inFlight.current = null;
        setSubmitting(false);
      }
    })();
    inFlight.current = send;
    return send;
  };

  const Chip = ({ selected, onPress, label }: { selected: boolean; onPress: () => void; label: string }) => (
    <Pressable
      onPress={onPress}
      className={`px-3 py-2 rounded-lg border ${
        selected
          ? 'bg-primary-500 border-primary-500'
          : 'bg-white dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
      }`}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
    >
      <Text variant="caption" color={selected ? 'inverse' : 'secondary'}>
        {label}
      </Text>
    </Pressable>
  );

  // Not offered before the stored request was looked up (TG-273).
  if (draft.checking) {
    return (
      <View className="mt-4">
        <Text variant="bodySmall" color="secondary">{t('corporate.form_checking')}</Text>
      </View>
    );
  }

  const shownError = initialError ?? (draft.corrupt ? t('corporate.form_storage_corrupt') : undefined);

  return (
    <View className="mt-4">
      {/* `!` beats the filled variant's bg-neutral-*, which Tailwind emits later. */}
      {shownError && (
        <Card variant="filled" padding="md" className="mb-4 !bg-error-light dark:!bg-error/20">
          <Text variant="bodySmall" color="error">{shownError}</Text>
        </Card>
      )}

      <Text variant="bodySmall" color="secondary" className="mb-3">
        {t('corporate.form_intro', {
          defaultValue:
            'Completa los datos de tu empresa para solicitar una cuenta corporativa. Te contactaremos en 1–2 días hábiles.',
        })}
      </Text>

      {/* Empresa */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">
          {t('corporate.company_label', { defaultValue: 'Empresa' })}
        </Text>
        <Input
          label={t('corporate.form_name_label', { defaultValue: 'Nombre comercial *' })}
          value={name}
          onChangeText={setName}
          placeholder={t('corporate.form_name_placeholder', { defaultValue: 'Ej: Hotel Palmares S.A.' })}
        />
        <View className="h-3" />
        <Input
          label={t('corporate.form_tax_id_label', { defaultValue: 'NIT' })}
          value={taxId}
          onChangeText={setTaxId}
          placeholder={t('corporate.form_optional', { defaultValue: 'Opcional' })}
        />

        <Text variant="caption" color="secondary" className="mt-3 mb-2">
          {t('corporate.form_sector_label', { defaultValue: 'Sector *' })}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {SECTORS.map((s) => (
            <Chip
              key={s.id}
              selected={sector === s.id}
              onPress={() => setSector(s.id)}
              label={t(s.labelKey, { defaultValue: s.defaultLabel })}
            />
          ))}
        </View>

        <Text variant="caption" color="secondary" className="mt-3 mb-2">
          {t('corporate.form_size_label', { defaultValue: 'Tamaño (empleados) *' })}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {SIZE_RANGES.map((s) => (
            <Chip key={s.id} selected={size === s.id} onPress={() => setSize(s.id)} label={s.label} />
          ))}
        </View>
      </Card>

      {/* Contacto */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">
          {t('corporate.contact', { defaultValue: 'Contacto' })}
        </Text>
        <Input
          label={t('corporate.form_contact_name_label', { defaultValue: 'Nombre del responsable' })}
          maxLength={200}
          value={contactName}
          onChangeText={setContactName}
        />
        <View className="h-3" />
        <Input
          label={t('corporate.form_phone_label', { defaultValue: 'Teléfono *' })}
          value={contactPhone}
          onChangeText={setContactPhone}
          keyboardType="phone-pad"
          placeholder={t('common:contact_sheet.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
          error={phoneInvalid ? t('corporate.request_phone_invalid') : undefined}
        />
        <View className="h-3" />
        <Input
          label={t('corporate.form_email_label', { defaultValue: 'Correo' })}
          value={contactEmail}
          onChangeText={setContactEmail}
          keyboardType="email-address"
          autoCapitalize="none"
        />
      </Card>

      {/* Operación */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">
          {t('corporate.form_operation_section', { defaultValue: 'Operación' })}
        </Text>
        <Input
          label={t('corporate.form_estimated_rides_label', { defaultValue: 'Viajes estimados por mes' })}
          value={estimatedRides}
          onChangeText={(text) => setEstimatedRides(corporateRequestRidesText(text))}
          keyboardType="numeric"
          placeholder={t('corporate.form_estimated_rides_placeholder', { defaultValue: 'Ej: 200' })}
          error={ridesTooMany ? t('corporate.form_rides_too_many', { max: CORPORATE_REQUEST_RIDES_MAX.toLocaleString('en-US') }) : undefined}
        />
        <Text variant="caption" color="secondary" className="mt-3 mb-1">
          {t('corporate.form_hours_label', { defaultValue: 'Horarios habituales (HH:MM)' })}
        </Text>
        <View className="flex-row items-center gap-2">
          <View className="flex-1">
            <Input value={hoursStart} onChangeText={setHoursStart} placeholder="08:00" />
          </View>
          <Text variant="body" color="secondary">—</Text>
          <View className="flex-1">
            <Input value={hoursEnd} onChangeText={setHoursEnd} placeholder="18:00" />
          </View>
        </View>
      </Card>

      {/* Pago */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">
          {t('corporate.form_payment_section', { defaultValue: 'Pago / Facturación' })}
        </Text>
        <Text variant="caption" color="secondary" className="mb-2">
          {t('corporate.form_payment_label', { defaultValue: 'Método de pago preferido' })}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {PAYMENT_OPTIONS.map((o) => (
            <Chip
              key={o.id}
              selected={payment === o.id}
              onPress={() => setPayment(o.id)}
              label={t(o.labelKey, { defaultValue: o.defaultLabel })}
            />
          ))}
        </View>
        <Pressable
          onPress={() => setRequiresInvoice((v) => !v)}
          className="flex-row items-center gap-2 mt-3"
          accessibilityRole="checkbox"
          accessibilityState={{ checked: requiresInvoice }}
        >
          <View
            className={`w-5 h-5 rounded border-2 items-center justify-center ${
              requiresInvoice
                ? 'bg-primary-500 border-primary-500'
                : 'border-neutral-300 dark:border-cuban-dark-ink-3'
            }`}
          >
            {requiresInvoice && <Text className="text-white text-xs">✓</Text>}
          </View>
          <Text variant="bodySmall">
            {t('corporate.form_requires_invoice', { defaultValue: 'Requiero factura mensual' })}
          </Text>
        </Pressable>
      </Card>

      {/* Comentarios */}
      <Card variant="outlined" padding="lg" className="mb-4">
        <Text variant="h4" className="mb-3">
          {t('corporate.form_comments_section', { defaultValue: 'Comentarios' })}
        </Text>
        <Input
          value={comments}
          onChangeText={setComments}
          placeholder={t('corporate.form_comments_placeholder', { defaultValue: 'Cualquier detalle adicional…' })}
          multiline
          numberOfLines={4}
          error={
            commentTooLong
              ? t('corporate.form_comment_too_long', { max: CORPORATE_REQUEST_COMMENT_MAX })
              : undefined
          }
        />
      </Card>

      <Button
        title={
          submitting
            ? t('corporate.form_submitting', { defaultValue: 'Enviando…' })
            : t('corporate.form_submit', { defaultValue: 'Enviar solicitud' })
        }
        variant="primary"
        size="lg"
        fullWidth
        loading={submitting}
        disabled={!canSubmit}
        onPress={handleSubmit}
      />
    </View>
  );
}
