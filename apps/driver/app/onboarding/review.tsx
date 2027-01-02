import React, { useRef, useState } from 'react';
import { View, Image, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { StatusStepper } from '@tricigo/ui/StatusStepper';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import { authService, driverService } from '@tricigo/api';
import { realEmail, formatPhoneForDisplay, vehicleNeedsPlate } from '@tricigo/utils';
import { platePayload } from '@/lib/vehiclePlate';
import { sportPayload } from '@/components/vehicle/SportMotoField';
import { vehiclePlateLabel } from '@/lib/vehicleLabel';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { documentsForVehicle, useOnboardingStore } from '@/stores/onboarding.store';
import { DOC_LABELS } from '@/utils/onboardingProgress';
import { SwitchAccountFooter } from '@/components/onboarding/SwitchAccountFooter';
import type { VehicleType } from '@tricigo/types';

function useSteps() {
  const { t } = useTranslation('driver');
  return [
    { key: 'personal', label: t('onboarding.step_personal_short', { defaultValue: 'Tus datos' }) },
    { key: 'vehicle', label: t('onboarding.step_vehicle', { defaultValue: 'Vehículo' }) },
    { key: 'documents', label: t('onboarding.step_docs', { defaultValue: 'Docs' }) },
    { key: 'review', label: t('onboarding.step_review', { defaultValue: 'Revisión' }) },
  ];
}

// The vehicle's name, in the driver's language (the onboarding's own labels).
const VEHICLE_TYPE_LABELS: Record<string, { labelKey: string; defaultLabel: string }> = {
  triciclo: { labelKey: 'onboarding.triciclo', defaultLabel: 'Triciclo' },
  moto: { labelKey: 'onboarding.moto', defaultLabel: 'Moto' },
  auto: { labelKey: 'onboarding.auto', defaultLabel: 'Auto' },
  confort: { labelKey: 'onboarding.vehicle_confort', defaultLabel: 'Confort' },
    bicicleta: { labelKey: 'onboarding.bicicleta', defaultLabel: 'Bicicleta' },
};

const VEHICLE_IMAGES: Record<string, any> = {
  triciclo_basico: require('../../assets/vehicles/selection/triciclo.png'),
  moto_standard: require('../../assets/vehicles/selection/moto.png'),
  // Mirror onboarding/vehicle-info.tsx: the Auto card uses the side-view
  // sedan from selection/ (matches triciclo/moto/confort). The top-down
  // almendrón marker stays on the live map only.
  auto_standard: require('../../assets/vehicles/selection/auto.png'),
  auto_confort: require('../../assets/vehicles/selection/confort.png'),
  bicicleta_envio: require('../../assets/vehicles/selection/bicicleta.png'),
};

export default function ReviewScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const STEPS = useSteps();
  const user = useAuthStore((s) => s.user);
  const setProfile = useDriverStore((s) => s.setProfile);
  const { personalInfo, vehicle, documents: allDocuments, driverProfileId, reset } = useOnboardingStore();
  const documents = documentsForVehicle(allDocuments, vehicle.type);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  // The address a confirmation link was already sent to from this screen. The store's
  // user is only refreshed at the end of a successful submission, so without this a
  // retry after a later step fails would send (and invalidate) a new link each time.
  const linkSentForRef = useRef<string | null>(null);
  // Optional marketing consent. Unchecked for anyone who never answered
  // (null/undefined). A person who already answered — in the client app,
  // which shares this users row, or on an earlier submission of this form
  // after a rejection — sees their recorded choice, so submitting the form
  // never silently flips it to "no".
  const [marketingOptIn, setMarketingOptIn] = useState(() => user?.marketing_opt_in === true);

  // The wizard only saves validated steps. A direct entry to Review can still have an empty draft.
  const missingPersonal = [
    !personalInfo.full_name.trim() && t('onboarding.full_name'),
    !personalInfo.phone.trim() && t('onboarding.phone'),
    !personalInfo.identity_number.trim() && t('onboarding.identity_number'),
    !personalInfo.province.trim() && t('onboarding.province'),
    !personalInfo.municipality.trim() && t('onboarding.municipality'),
    !personalInfo.address.trim() && t('onboarding.address'),
  ].filter(Boolean);
  // TG-4: a bicycle has no make, model, year, plate or seats: the vehicle form's rule.
  const isBicycle = !!vehicle.type && !vehicleNeedsPlate(vehicle.type as VehicleType);
  const missingVehicle = [
    !vehicle.type && t('onboarding.vehicle_type'),
    !isBicycle && !vehicle.make.trim() && t('onboarding.vehicle_make'),
    !isBicycle && !vehicle.model.trim() && t('onboarding.vehicle_model'),
    !isBicycle && !vehicle.year.trim() && t('onboarding.vehicle_year'),
    !vehicle.color.trim() && t('onboarding.vehicle_color'),
    !isBicycle && !vehicle.plate_number.trim() && t('onboarding.plate_number'),
    !isBicycle && !vehicle.capacity.trim() && t('onboarding.max_passengers'),
  ].filter(Boolean);
  const personalComplete = missingPersonal.length === 0;
  const vehicleComplete = missingVehicle.length === 0;
  const requiredDocs = documents.filter((doc) => !doc.optional);
  const missingDocs = requiredDocs.filter((doc) => !doc.uploaded);
  const requiredTotal = requiredDocs.length;
  const requiredUploaded = requiredTotal - missingDocs.length;
  const canSubmit = personalComplete && vehicleComplete && missingDocs.length === 0 && termsAccepted;

  const handleSubmit = async () => {
    if (submitting || !user || !driverProfileId || !canSubmit) return;

    setSubmitting(true);
    setError('');
    try {
      // 1. Update user profile (name, email on users table)
      const typedEmail = (personalInfo.email ?? '').trim();
      const emailChanged =
        !!typedEmail && typedEmail.toLowerCase() !== (realEmail(user.email) ?? '').toLowerCase();
      await authService.updateProfile(user.id, {
        full_name: personalInfo.full_name,
        email: personalInfo.email || null,
        phone: personalInfo.phone || undefined,
      });

      // 1a. Since 00635 no receipt, status mail or contract reaches an address the
      // driver never confirmed, and onboarding saved it without sending the link.
      // Its own try/catch: a failure never blocks the submission (the home banner
      // and Profile offer "Reenviar enlace").
      if (emailChanged && linkSentForRef.current !== typedEmail.toLowerCase()) {
        try {
          await authService.addBackupEmail(typedEmail);
          linkSentForRef.current = typedEmail.toLowerCase();
        } catch (err) {
          console.warn('Onboarding confirmation link error:', err);
        }
      }

      // 1b. Marketing consent (optional). Written only when it differs from
      // what is on record, so an unchanged answer keeps its original date
      // and source. Its own try/catch: a failure here must never block the
      // submission — a driver left at null is asked again in-app later.
      if (user.marketing_opt_in !== marketingOptIn) {
        try {
          await authService.setMarketingOptIn(user.id, marketingOptIn, 'signup');
        } catch (err) {
          console.warn('Onboarding marketing consent error:', err);
        }
      }

      // 2. Save personal identity info to driver_profiles
      await driverService.updatePersonalInfo(driverProfileId, {
        identity_number: personalInfo.identity_number || undefined,
        address: personalInfo.address || undefined,
        province: personalInfo.province || undefined,
        municipality: personalInfo.municipality || undefined,
        has_criminal_record: personalInfo.has_criminal_record,
        criminal_record_details: personalInfo.has_criminal_record ? personalInfo.criminal_record_details || undefined : undefined,
      });

      // 3. Register vehicle
      await driverService.registerVehicle({
        driver_id: driverProfileId,
        type: vehicle.type as VehicleType,
        make: vehicle.make,
        model: vehicle.model,
        // A bicycle has no year or seats: the columns are NOT NULL, so 0.
        year: parseInt(vehicle.year, 10) || 0,
        color: vehicle.color,
        // 00745: "Sin chapa" for a moto or triciclo without a plate.
        // A bicycle is always "Sin chapa" (TG-4, 00782).
        ...platePayload(vehicle.plate_number, !isBicycle && vehicle.has_plate !== false, vehicle.type),
        // A bicycle has no seats: the column is NOT NULL, so 0.
        capacity: parseInt(vehicle.capacity, 10) || 0,
        accepts_cargo: vehicle.accepts_cargo,
        max_cargo_weight_kg: vehicle.accepts_cargo && vehicle.max_cargo_weight_kg ? parseFloat(vehicle.max_cargo_weight_kg) : null,
        max_cargo_length_cm: vehicle.accepts_cargo && vehicle.max_cargo_length_cm ? parseInt(vehicle.max_cargo_length_cm, 10) : null,
        max_cargo_width_cm: vehicle.accepts_cargo && vehicle.max_cargo_width_cm ? parseInt(vehicle.max_cargo_width_cm, 10) : null,
        max_cargo_height_cm: vehicle.accepts_cargo && vehicle.max_cargo_height_cm ? parseInt(vehicle.max_cargo_height_cm, 10) : null,
        accepted_cargo_categories: vehicle.accepts_cargo ? vehicle.accepted_cargo_categories : [],
        ...sportPayload(vehicle.type, vehicle.sport === true),
        is_active: true,
        photo_url: null,
      });

      // 3. Submit for verification (status → under_review). termsAccepted
      // stamps driver_profiles.terms_accepted_at in the same update — the
      // acceptance-contract trigger (00405) reads it to date the contract.
      const sentProfile = await driverService.submitForVerification(driverProfileId, { termsAccepted });

      // 4. The application is sent: the store says so before anything else can
      // fail, or the waiting screen would take the driver for one who did not.
      setProfile(sentProfile);

      // 5. Update auth user in store. Best-effort: a failure here is not a
      // failed submission.
      try {
        const updatedUser = await authService.getCurrentUser();
        if (updatedUser) useAuthStore.getState().setUser(updatedUser);
      } catch (err) {
        console.warn('Onboarding user refresh error:', err);
      }

      // 6. Clear onboarding draft
      reset();

      // 7. Navigate to pending
      router.replace('/onboarding/pending');
    } catch (err) {
      console.error('Onboarding submit error:', err);
      setError(t('errors.generic'));
      // Consistent with other onboarding screens: global toast in case
      // the inline red text is below the fold.
      Toast.show({ type: 'error', text1: t('errors.generic'), visibilityTime: 3000 });
    } finally {
      setSubmitting(false);
    }
  };

  // UX: tiny "Editar" header-action that jumps back to a specific step.
  // Without this, a driver who spots a typo has no visible way to fix it
  // short of killing the app and starting over.
  const EditLink = ({ step }: { step: 'personal-info' | 'vehicle-info' | 'documents' }) => (
    <Pressable
      onPress={() => router.push(`/onboarding/${step}`)}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={t('onboarding.edit_section', { defaultValue: 'Editar sección' })}
    >
      <Text variant="caption" style={{ color: midnightEmber.accent[500], fontWeight: '600' }}>
        {t('common.edit', { defaultValue: 'Editar' })}
      </Text>
    </Pressable>
  );

  // TG-99: the scroll runs to the bottom edge, and its content ends with the inset.
  return (
    <Screen edges={['left', 'right']} scroll bg="dark" statusBarStyle="light-content" padded style={{ paddingBottom: insets.bottom }}>
      <View className="pt-4">
        <StatusStepper steps={STEPS} currentStep="review" variant="dark" className="mb-6" />

        <Text variant="h3" color="inverse" className="mb-1">
          {t('onboarding.step_review')}
        </Text>
        <Text variant="bodySmall" color="secondary" className="mb-6" style={{ color: midnightEmber.map.text.secondary }}>
          {t('onboarding.step_n_of_total', { step: 4, total: 4 })}
        </Text>

        {/* Personal Info */}
        <Card forceDark variant="surface" padding="md" className="mb-4">
          <View className="flex-row items-center justify-between mb-2">
            <Text variant="label" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
              {t('onboarding.personal_info_summary')}
            </Text>
            <EditLink step="personal-info" />
          </View>
          {personalInfo.full_name.trim() ? <Text variant="body" color="inverse">{personalInfo.full_name}</Text> : null}
          {!personalComplete && (
            <Text variant="bodySmall" style={{ color: midnightEmber.state.warning }}>
              {t('onboarding.complete_personal_first')} {missingPersonal.join(', ')}
            </Text>
          )}
          <Text variant="bodySmall" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>{formatPhoneForDisplay(personalInfo.phone || user?.phone)}</Text>
          {personalInfo.email ? (
            <Text variant="bodySmall" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>{personalInfo.email}</Text>
          ) : null}
        </Card>

        {/* Vehicle — Visual card with image */}
        <Card forceDark variant="surface" padding="md" className="mb-4">
          <View className="flex-row items-center justify-between mb-3">
            <Text variant="label" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
              {t('onboarding.vehicle_summary')}
            </Text>
            <EditLink step="vehicle-info" />
          </View>
          {vehicleComplete ? (
            <>
              <View className="flex-row items-center mb-3">
                {vehicle.service_type_slug && VEHICLE_IMAGES[vehicle.service_type_slug] && (
                  <Image
                    source={VEHICLE_IMAGES[vehicle.service_type_slug]}
                    style={{ width: 64, height: 64, marginRight: 12 }}
                    resizeMode="contain"
                  />
                )}
                <View className="flex-1">
                  <Text variant="body" color="inverse" className="font-bold">
                    {(() => {
                      const label = VEHICLE_TYPE_LABELS[vehicle.service_type_slug === 'auto_confort' ? 'confort' : vehicle.type ?? ''];
                      return label ? t(label.labelKey, { defaultValue: label.defaultLabel }) : '';
                    })()}
                  </Text>
                  <Text variant="bodySmall" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
                    {[vehicle.make, vehicle.model, vehicle.year && `(${vehicle.year})`].filter(Boolean).join(' ')}
                  </Text>
                </View>
              </View>
              <View className="flex-row flex-wrap gap-2 mb-2">
                <View
                  className="px-3 py-1.5 rounded-full"
                  style={{ backgroundColor: midnightEmber.map.bg.elevated }}
                >
                  <Text variant="caption" color="inverse">{vehicle.color}</Text>
                </View>
                <View
                  className="px-3 py-1.5 rounded-full"
                  style={{ backgroundColor: midnightEmber.map.bg.elevated }}
                >
                  <Text variant="caption" color="inverse">
                    {vehiclePlateLabel({ plate_number: vehicle.plate_number, has_plate: vehicle.has_plate }, t)}
                  </Text>
                </View>
                {!isBicycle && (
                  <View
                    className="px-3 py-1.5 rounded-full flex-row items-center gap-1"
                    style={{ backgroundColor: midnightEmber.map.bg.elevated }}
                  >
                    <Ionicons name="people" size={12} color={midnightEmber.map.text.tertiary} />
                    <Text variant="caption" color="inverse">{t('onboarding.vehicle_capacity', { count: Number(vehicle.capacity) || 0, defaultValue: '{{count}} pasajeros' })}</Text>
                  </View>
                )}
              </View>
              {vehicle.accepts_cargo && (
                <View
                  className="flex-row items-center rounded-lg px-3 py-2 mt-1"
                  style={{ backgroundColor: midnightEmber.accent.glow }}
                >
                  <Ionicons name="cube" size={14} color={midnightEmber.accent[500]} />
                  <Text variant="caption" color="accent" className="ml-2">
                    {t('onboarding.accepts_deliveries_max', {
                      defaultValue: 'Acepta envíos — Máx. {{kg}} kg',
                      kg: vehicle.max_cargo_weight_kg,
                    })}
                  </Text>
                </View>
              )}
            </>
          ) : (
            <Text variant="bodySmall" style={{ color: midnightEmber.state.warning }}>
              {t('onboarding.complete_vehicle_first')} {missingVehicle.join(', ')}
            </Text>
          )}
        </Card>

        {/* Documents */}
        <Card forceDark variant="surface" padding="md" className="mb-6">
          <View className="flex-row items-center justify-between mb-2">
            <Text variant="label" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
              {t('onboarding.documents_summary')}
            </Text>
            <EditLink step="documents" />
          </View>
          <View className="flex-row items-center">
            <Ionicons
              name={requiredUploaded === requiredTotal ? 'checkmark-circle' : 'alert-circle'}
              size={20}
              color={requiredUploaded === requiredTotal ? midnightEmber.state.success : midnightEmber.state.warning}
            />
            <Text variant="body" color="inverse" className="ml-2">
              {t('onboarding.documents_count', { count: requiredUploaded, total: requiredTotal })}
            </Text>
          </View>
          {missingDocs.length > 0 && (
            <Text variant="bodySmall" style={{ color: midnightEmber.state.warning }} className="mt-2">
              {missingDocs.map((doc) => t(DOC_LABELS[doc.document_type])).join(', ')}
            </Text>
          )}
        </Card>

        {/* OFAC defense disclaimer: clarify the legal nature of the
            wallet so the relationship between the driver, the platform,
            and the payment processor is unambiguous. The driver is an
            independent service provider; the wallet is internal account
            credit, not an international monetary transfer. */}
        <Card forceDark variant="surface" padding="md" className="mb-4">
          <View className="flex-row items-start gap-2">
            <Ionicons
              name="shield-checkmark-outline"
              size={18}
              color={midnightEmber.map.text.tertiary}
              style={{ marginTop: 2 }}
            />
            <View className="flex-1">
              <Text variant="caption" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
                {t('onboarding.legal_disclaimer', {
                  defaultValue:
                    'Al registrarte aceptas que TriciGo es una plataforma que conecta pasajeros y conductores independientes. Tu billetera es saldo interno canjeable por servicios de transporte físico — no es una transferencia internacional de dinero ni una cuenta bancaria.',
                })}
              </Text>
            </View>
          </View>
        </Card>

        {/* Explicit T&C acceptance (00405): the timestamp is stamped
            server-side in the same submit update, and the acceptance
            contract PDF is generated/emailed from it. Submit stays
            disabled until the driver checks the box. */}
        <Card forceDark variant="surface" padding="md" className="mb-4">
          <Pressable
            onPress={() => setTermsAccepted((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: termsAccepted }}
            accessibilityLabel={t('onboarding.accept_terms', {
              defaultValue: 'He leído y acepto los Términos y Condiciones de TriciGo.',
            })}
            hitSlop={8}
            className="flex-row items-start gap-2"
          >
            <Ionicons
              name={termsAccepted ? 'checkbox' : 'square-outline'}
              size={22}
              color={termsAccepted ? midnightEmber.accent[500] : midnightEmber.map.text.tertiary}
              style={{ marginTop: 1 }}
            />
            <View className="flex-1">
              <Text variant="bodySmall" color="inverse">
                {t('onboarding.accept_terms', {
                  defaultValue: 'He leído y acepto los Términos y Condiciones de TriciGo.',
                })}
              </Text>
            </View>
          </Pressable>
          {/* Out of the checkbox: inside it VoiceOver never reached the terms. Under its words: 22 of the box and 8 of gap. */}
          <Pressable
            onPress={() => router.push('/profile/terms')}
            accessibilityRole="link"
            style={{ marginLeft: 30, minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}
          >
            <Text variant="caption" style={{ color: midnightEmber.accent[500] }}>
              {t('onboarding.read_terms', { defaultValue: 'Leer los Términos y Condiciones' })}
            </Text>
          </Pressable>
        </Card>

        {/* Optional marketing consent (email). Unchecked by
            default and never gates Submit — it is saved alongside the
            profile in handleSubmit and can be changed later in Settings. */}
        <Card forceDark variant="surface" padding="md" className="mb-4">
          <Pressable
            onPress={() => setMarketingOptIn((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: marketingOptIn }}
            accessibilityLabel={t('profile.marketing_opt_in_label', {
              ns: 'common',
              defaultValue: 'Quiero recibir novedades y promociones de TriciGo por correo.',
            })}
            hitSlop={8}
            className="flex-row items-start gap-2"
          >
            <Ionicons
              name={marketingOptIn ? 'checkbox' : 'square-outline'}
              size={22}
              color={marketingOptIn ? midnightEmber.accent[500] : midnightEmber.map.text.tertiary}
              style={{ marginTop: 1 }}
            />
            <View className="flex-1">
              <Text variant="bodySmall" color="inverse">
                {t('profile.marketing_opt_in_label', {
                  ns: 'common',
                  defaultValue: 'Quiero recibir novedades y promociones de TriciGo por correo.',
                })}
              </Text>
              <Text variant="caption" style={{ color: midnightEmber.map.text.secondary, marginTop: 4 }}>
                {t('profile.marketing_opt_in_hint', {
                  ns: 'common',
                  defaultValue: 'Puedes cambiarlo cuando quieras en Ajustes.',
                })}
              </Text>
            </View>
          </Pressable>
        </Card>

        {error ? (
          <Text variant="bodySmall" color="error" style={{ color: colors.error.onDark }} className="mb-4 text-center">{error}</Text>
        ) : null}

        <Button
          title={submitting ? t('onboarding.submitting') : t('onboarding.submit')}
          size="lg"
          fullWidth
          onPress={handleSubmit}
          loading={submitting}
          disabled={submitting || !driverProfileId || !canSubmit}
          forceDark
        />
        {/* UX: when Submit is disabled because docs are missing, say so
             explicitly. Previously the button just looked grayed out with
             no explanation — drivers thought the app was broken. */}
        {!submitting && missingDocs.length > 0 && (
          <Text variant="caption" style={{ color: midnightEmber.state.warning, textAlign: 'center', marginTop: 8 }}>
            {t('onboarding.submit_disabled_docs', {
              count: missingDocs.length,
            })}
          </Text>
        )}
        {!submitting && personalComplete && vehicleComplete && missingDocs.length === 0 && !termsAccepted && (
          <Text variant="caption" style={{ color: midnightEmber.state.warning, textAlign: 'center', marginTop: 8 }}>
            {t('onboarding.submit_disabled_terms', {
              defaultValue: 'Debes aceptar los Términos y Condiciones para enviar.',
            })}
          </Text>
        )}

        {/* BUG-299: escape hatch — driver can switch accounts at any
            onboarding step. Without this they're trapped after OTP. */}
        <SwitchAccountFooter />
      </View>
    </Screen>
  );
}
