import React, { useEffect, useState } from 'react';
import { View, Pressable, Image, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Toast from 'react-native-toast-message';
import { Screen } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { StatusStepper } from '@tricigo/ui/StatusStepper';
import { AnimatedCard } from '@tricigo/ui/AnimatedCard';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { useAuthStore } from '@/stores/auth.store';
import { ensureDriverProfile } from '@/lib/ensureDriverProfile';
import { SwitchAccountFooter } from '@/components/onboarding/SwitchAccountFooter';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { useAndroidKeyboardRoom } from '@tricigo/ui/useAndroidKeyboardRoom';
import { useFirstErrorReveal } from '@/hooks/useFirstErrorReveal';
import { Switch } from '@tricigo/ui/Switch';
import { driverService } from '@tricigo/api';
import { BICYCLE_MAX_WEIGHT_KG, isValidVehicleYear, sanitizeText, PACKAGE_CATEGORY_LABELS } from '@tricigo/utils';
import { PlateField, plateErrorText } from '@/components/vehicle/PlateField';
import { liveFieldErrors, vehicleExample } from '@/components/vehicle/VehicleFields';
import { SportMotoField } from '@/components/vehicle/SportMotoField';
import { canHaveNoPlate, isPlateAcceptable, plateFormState, platePayload } from '@/lib/vehiclePlate';
import type { VehicleType, PackageCategory, ServiceTypeSlug } from '@tricigo/types';
import { PACKAGE_CATEGORIES } from '@tricigo/types';
import { useBicycleSupported } from '@/hooks/useBicycleSupported';

function useSteps() {
  const { t } = useTranslation('driver');
  return [
    { key: 'personal', label: t('onboarding.step_personal_short', { defaultValue: 'Tus datos' }) },
    { key: 'vehicle', label: t('onboarding.step_vehicle', { defaultValue: 'Vehículo' }) },
    { key: 'documents', label: t('onboarding.step_docs', { defaultValue: 'Docs' }) },
    { key: 'review', label: t('onboarding.step_review', { defaultValue: 'Revisión' }) },
  ];
}

/** The form fields top to bottom, for TG-72's "go to the first error". */
const FIELD_ORDER = ['type', 'make', 'model', 'year', 'color', 'plate', 'capacity', 'cargo_weight', 'cargo_categories'] as const;

/** TG-72: the chosen vehicle is marked in the brand orange for every type
 * (each type used its own color before: the moto was blue). */
const SELECTED_COLOR = midnightEmber.accent[500];
const SELECTED_BG = midnightEmber.accent.glow;

// Vehicle type configurations with images and metadata
const VEHICLE_CONFIGS = [
  {
    vehicleType: 'triciclo' as VehicleType,
    serviceSlug: 'triciclo_basico' as ServiceTypeSlug,
    labelKey: 'onboarding.triciclo',
    descKey: 'onboarding.vehicle_triciclo_desc',
    defaultCapacity: 3,
    maxCapacity: 8,
    image: require('../../assets/vehicles/selection/triciclo.png'),
  },
  {
    vehicleType: 'moto' as VehicleType,
    serviceSlug: 'moto_standard' as ServiceTypeSlug,
    labelKey: 'onboarding.moto',
    descKey: 'onboarding.vehicle_moto_desc',
    defaultCapacity: 1,
    maxCapacity: 1,
    image: require('../../assets/vehicles/selection/moto.png'),
  },
  {
    vehicleType: 'auto' as VehicleType,
    serviceSlug: 'auto_standard' as ServiceTypeSlug,
    labelKey: 'onboarding.auto',
    descKey: 'onboarding.vehicle_auto_desc',
    defaultCapacity: 4,
    maxCapacity: 16,
    // Auto card uses the side-view sedan from selection/ (renewed
    // 2026-06-05) so it matches the side-view style of triciclo/moto/
    // confort cards. markers/auto_clasico.png is a top-down map icon \u2014
    // kept only for the live map (RideMapView).
    image: require('../../assets/vehicles/selection/auto.png'),
  },
  {
    // 00263: 'confort' is now a first-class vehicle_type. The
    // driver's row in vehicles.type persists as 'confort', and
    // find_best_drivers matches it exclusively against
    // ServiceTypeSlug='auto_confort' bookings.
    vehicleType: 'confort' as VehicleType,
    serviceSlug: 'auto_confort' as ServiceTypeSlug,
    labelKey: 'onboarding.vehicle_confort',
    descKey: 'onboarding.vehicle_confort_desc',
    defaultCapacity: 4,
    maxCapacity: 16,
    image: require('../../assets/vehicles/selection/confort.png'),
  },
  {
    // TG-4: only deliveries. A bicimoto is registered as a moto.
    vehicleType: 'bicicleta' as VehicleType,
    serviceSlug: 'bicicleta_envio' as ServiceTypeSlug,
    labelKey: 'onboarding.bicicleta',
    descKey: 'onboarding.vehicle_bicicleta_desc',
    defaultCapacity: 0,
    maxCapacity: 0,
    image: require('../../assets/vehicles/selection/bicicleta.png'),
  },
];

export default function VehicleInfoScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const STEPS = useSteps();
  const { isPhone } = useResponsive();
  const { vehicle, setVehicle } = useOnboardingStore();
  const user = useAuthStore((s) => s.user);

  // Create the driver_profiles row EARLY (step 2) so the Documents step (step 3)
  // never reaches an upload with a missing profile — the storage-upload EF would
  // reject that with 403 and the DB row insert would FK-fail. Best-effort +
  // idempotent (shared module-level dedupe); if it fails on a bad connection the
  // Documents step retries it as a backstop, exactly as before.
  useEffect(() => {
    if (!user?.id || useOnboardingStore.getState().driverProfileId) return;
    ensureDriverProfile(user.id).catch(() => {
      /* backstop: onboarding/documents.tsx resolves it on demand */
    });
  }, [user?.id]);

  // Rebuild the selected slug when returning to this screen.
  // service_type_slug is preferred (set on first selection), but
  // for legacy in-memory state we fall back to vehicle.type.
  const [selectedSlug, setSelectedSlug] = useState<ServiceTypeSlug | null>(
    (() => {
      if (vehicle.service_type_slug) return vehicle.service_type_slug;
      switch (vehicle.type) {
        case 'triciclo': return 'triciclo_basico';
        case 'moto':     return 'moto_standard';
        case 'auto':     return 'auto_standard';
        case 'confort':  return 'auto_confort';
        case 'bicicleta': return 'bicicleta_envio';
        default:         return null;
      }
    })(),
  );
  // TG-4: the bicycle only once the server takes it (00781). A draft that chose it before goes back
  // to choosing, so the driver does not upload documents for a vehicle the server refuses.
  const bicycleSupported = useBicycleSupported();
  const vehicleChoices = VEHICLE_CONFIGS.filter((c) => c.vehicleType !== 'bicicleta' || bicycleSupported === true);
  useEffect(() => {
    if (bicycleSupported !== false || selectedSlug !== 'bicicleta_envio') return;
    setSelectedSlug(null);
    const draft = useOnboardingStore.getState().vehicle;
    setVehicle({ ...draft, type: null, service_type_slug: undefined });
  }, [bicycleSupported, selectedSlug, setVehicle]);
  const selectedConfig = VEHICLE_CONFIGS.find((c) => c.serviceSlug === selectedSlug) || null;
  const vehicleType = selectedConfig?.vehicleType || null;
  const example = vehicleExample(vehicleType);

  const [make, setMake] = useState(vehicle.make);
  const [model, setModel] = useState(vehicle.model);
  const [year, setYear] = useState(vehicle.year);
  const [color, setColor] = useState(vehicle.color);
  // 00745: "Sin chapa" comes back as an empty field with the box ticked.
  const [plateNumber, setPlateNumber] = useState(() => plateFormState(vehicle).plate);
  const [hasPlate, setHasPlate] = useState(() => plateFormState(vehicle).hasPlate);
  const [capacity, setCapacity] = useState(vehicleType === 'moto' ? '1' : vehicle.capacity);
  const [sport, setSport] = useState(vehicle.sport === true);
  const isBicycle = vehicleType === 'bicicleta';
  const [cargoSwitch, setAcceptsCargo] = useState(vehicle.accepts_cargo);
  // A bicycle always takes deliveries: there is no switch for it.
  const acceptsCargo = isBicycle || cargoSwitch;
  const [maxCargoWeight, setMaxCargoWeight] = useState(vehicle.max_cargo_weight_kg);
  const [maxCargoLength, setMaxCargoLength] = useState(vehicle.max_cargo_length_cm);
  const [maxCargoWidth, setMaxCargoWidth] = useState(vehicle.max_cargo_width_cm);
  const [maxCargoHeight, setMaxCargoHeight] = useState(vehicle.max_cargo_height_cm);
  const [acceptedCategories, setAcceptedCategories] = useState<PackageCategory[]>(vehicle.accepted_cargo_categories);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { scrollRef, contentRef, fieldRef, inputRef, revealFirstError } = useFirstErrorReveal(FIELD_ORDER);
  const { keyboardRoom, revealField } = useAndroidKeyboardRoom(scrollRef, contentRef);

  const missingFields = [
    !selectedSlug && t('onboarding.vehicle_type'),
    // TG-4: a bicycle has no make, model, year, plate or seats to ask for.
    !isBicycle && !sanitizeText(make) && t('onboarding.vehicle_make'),
    !isBicycle && !sanitizeText(model) && t('onboarding.vehicle_model'),
    !isBicycle && !year.trim() && t('onboarding.vehicle_year'),
    !sanitizeText(color) && t('onboarding.vehicle_color'),
    // "Sin chapa" (00745) leaves the field empty on purpose: only a plate the vehicle must have is missing.
    !isBicycle && (hasPlate || !canHaveNoPlate(vehicleType)) && !plateNumber.trim() && t('onboarding.plate_number'),
    !isBicycle && !capacity.trim() && t('onboarding.max_passengers'),
    acceptsCargo && !maxCargoWeight.trim() && t('onboarding.max_cargo_weight'),
    acceptsCargo && !acceptedCategories.length && t('onboarding.cargo_categories'),
  ].filter(Boolean);
  const nextDisabledReason = missingFields.length
    ? t('onboarding.vehicle_missing_fields', { fields: missingFields.join(', ') })
    : '';

  const handleTypeSelect = (config: typeof VEHICLE_CONFIGS[number]) => {
    setSelectedSlug(config.serviceSlug);
    if (config.vehicleType === 'bicicleta') return;
    if (!capacity || capacity === '0') {
      setCapacity(String(config.defaultCapacity));
    }
    // Moto always 1 passenger
    if (config.vehicleType === 'moto') {
      setCapacity('1');
    }
    // An auto needs a plate: only a moto or a triciclo can go without one.
    if (!canHaveNoPlate(config.vehicleType)) setHasPlate(true);
  };

  // The checks of "Siguiente" on the values as they are now (TG-337: also used to clear an error
  // as soon as its field is right).
  const fieldErrors = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!selectedSlug) e.type = t('onboarding.error_vehicle_type_required');
    // A bicycle is told apart by its color and photo: make and model are optional.
    if (!isBicycle && !sanitizeText(make)) e.make = t('onboarding.error_make_required');
    if (!isBicycle && !sanitizeText(model)) e.model = t('onboarding.error_model_required');
    if (!isBicycle && !isValidVehicleYear(year)) e.year = t('onboarding.error_year_invalid');
    if (!sanitizeText(color)) e.color = t('onboarding.error_color_required');
    // A bicycle has no plate (TG-4): it is always "Sin chapa".
    if (!isBicycle && !isPlateAcceptable(plateNumber, hasPlate, vehicleType)) e.plate = plateErrorText(vehicleType, t);
    const c = parseInt(capacity, 10);
    const maxCap = selectedConfig?.maxCapacity || 4;
    if (!isBicycle && (!c || c < 1 || c > maxCap)) e.capacity = t('onboarding.error_capacity_invalid', { max: maxCap });
    if (acceptsCargo) {
      if (!maxCargoWeight || parseFloat(maxCargoWeight) <= 0 || isNaN(parseFloat(maxCargoWeight))) {
        e.cargo_weight = t('onboarding.error_cargo_weight_required', { defaultValue: 'Ingresa el peso máximo de carga' });
      } else if (isBicycle && parseFloat(maxCargoWeight) > BICYCLE_MAX_WEIGHT_KG) {
        e.cargo_weight = t('onboarding.error_bicycle_weight', { max: BICYCLE_MAX_WEIGHT_KG });
      }
      if (acceptedCategories.length === 0) {
        e.cargo_categories = t('onboarding.error_cargo_categories_required', { defaultValue: 'Selecciona al menos una categoría' });
      }
    }
    return e;
  };

  const validate = (): Record<string, string> => {
    const e = fieldErrors();
    setErrors(e);
    return e;
  };
  // TG-337: a flagged field loses its error as soon as its value is right; one that is still wrong
  // keeps it (with its current text, so a new type updates the plate's). Nothing new is flagged
  // before "Siguiente".
  const shownErrors = liveFieldErrors(errors, fieldErrors(), FIELD_ORDER);

  const handleNext = () => {
    const found = validate();
    if (Object.keys(found).length > 0) {
      revealFirstError(found);
      // Same pattern as personal-info.tsx — a global toast when the
      // button appears to do nothing. Vehicle form is even longer,
      // errors are easier to miss inline.
      Toast.show({
        type: 'error',
        text1: t('onboarding.validation_summary_title', { defaultValue: 'Revisa los campos' }),
        text2: t('onboarding.validation_summary_sub', { defaultValue: 'Faltan datos o hay errores marcados en rojo.' }),
        visibilityTime: 3000,
      });
      return;
    }
    setVehicle({
      type: vehicleType,
      service_type_slug: selectedSlug || undefined,
      make: sanitizeText(make),
      model: sanitizeText(model),
      year: isBicycle ? '' : year,
      color: sanitizeText(color),
      ...platePayload(plateNumber, isBicycle ? false : hasPlate, vehicleType),
      capacity: isBicycle ? '' : capacity,
      accepts_cargo: acceptsCargo,
      max_cargo_weight_kg: acceptsCargo ? maxCargoWeight : '',
      max_cargo_length_cm: acceptsCargo ? maxCargoLength : '',
      max_cargo_width_cm: acceptsCargo ? maxCargoWidth : '',
      max_cargo_height_cm: acceptsCargo ? maxCargoHeight : '',
      accepted_cargo_categories: acceptsCargo ? acceptedCategories : [],
      sport: vehicleType === 'moto' && sport,
    });
    const profileId = useOnboardingStore.getState().driverProfileId;
    if (profileId && vehicleType) void driverService.saveSignupVehicleType(profileId, vehicleType).catch(() => {});
    router.push('/onboarding/documents');
  };

  return (
    <Screen edges={['left', 'right']} bg="dark" statusBarStyle="light-content" padded={false}>
      {/* The ScrollView below handles the keyboard: on iOS by itself, in window coordinates, and on
          Android with useAndroidKeyboardRoom. KeyboardAvoidingView measures from its parent and misses
          the stack header, and with edge to edge it left fields under the keyboard (TG-479). */}
      <View className="flex-1">
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 40 + insets.bottom + keyboardRoom }}
          automaticallyAdjustKeyboardInsets
          onFocus={revealField}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View ref={contentRef} collapsable={false}>
          {/* Header gradient */}
          <LinearGradient
            colors={[midnightEmber.map.bg.surface, midnightEmber.map.bg.canvas]}
            style={{ paddingTop: 12, paddingBottom: 20, paddingHorizontal: 20 }}
          >
            <View style={!isPhone ? { maxWidth: 480, width: '100%', alignSelf: 'center' } : undefined}>
              <StatusStepper steps={STEPS} currentStep="vehicle" variant="dark" className="mb-4" />
            </View>
          </LinearGradient>

          {/* Orange accent line */}
          <LinearGradient
            colors={[midnightEmber.accent[500], midnightEmber.accent[400]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ height: 3 }}
          />

          <View
            className="px-5 pt-6"
            style={!isPhone ? { maxWidth: 480, width: '100%', alignSelf: 'center' } : undefined}
          >
            {/* ─── Section: Vehicle Type ─── */}
            <AnimatedCard delay={0} duration={400}>
              <View className="flex-row items-center mb-5">
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 9999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 12,
                    backgroundColor: midnightEmber.accent[100],
                  }}
                >
                  <Ionicons name="car-sport" size={20} color={midnightEmber.accent[500]} />
                </View>
                <View>
                  <Text variant="h3" color="inverse">
                    {t('onboarding.vehicle_type')}
                  </Text>
                  <Text variant="caption" color="secondary" style={{ color: midnightEmber.map.text.secondary }}>
                    {t('onboarding.step_n_of_total', { step: 2, total: 4 })}
                  </Text>
                </View>
              </View>
            </AnimatedCard>

            {/* Vehicle type cards — 2x2 grid */}
            <AnimatedCard delay={100} duration={400}>
              <View ref={fieldRef('type')} collapsable={false} className="flex-row flex-wrap gap-3 mb-5">
                {vehicleChoices.map((config) => {
                  const isSelected = selectedSlug === config.serviceSlug;
                  return (
                    <Pressable
                      key={config.serviceSlug}
                      onPress={() => handleTypeSelect(config)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: isSelected }}
                      accessibilityLabel={t(config.labelKey, { defaultValue: config.labelKey })}
                      testID={`vehicle-type-${config.vehicleType}`}
                      style={{
                        width: '47.5%',
                        borderWidth: 2,
                        borderColor: isSelected ? SELECTED_COLOR : midnightEmber.map.bg.elevated,
                        borderRadius: 16,
                        backgroundColor: isSelected ? SELECTED_BG : midnightEmber.map.bg.surface,
                        padding: 16,
                        alignItems: 'center',
                      }}
                    >
                      <Image
                        source={config.image}
                        style={{ width: 72, height: 72, marginBottom: 8, borderRadius: 12 }}
                        resizeMode="contain"
                      />
                      <Text
                        variant="body"
                        style={{ color: isSelected ? SELECTED_COLOR : midnightEmber.map.text.primary, fontWeight: '700', textAlign: 'center' }}
                      >
                        {t(config.labelKey, { defaultValue: config.labelKey })}
                      </Text>
                      {isSelected && (
                        <View style={{ position: 'absolute', top: 8, right: 8 }}>
                          <Ionicons name="checkmark-circle" size={20} color={SELECTED_COLOR} />
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
              {isBicycle ? (
                <Text variant="caption" className="mb-4 -mt-2" style={{ color: midnightEmber.map.text.secondary }}>
                  {t('onboarding.bicycle_note', { max: BICYCLE_MAX_WEIGHT_KG })}
                </Text>
              ) : null}
              {shownErrors.type ? (
                <Text variant="caption" color="error" style={{ color: colors.error.onDark }} className="mb-3 -mt-2">{shownErrors.type}</Text>
              ) : null}
            </AnimatedCard>

            {/* ─── Section: Vehicle Details ─── */}
            {selectedSlug && (
              <>
                <AnimatedCard delay={200} duration={400}>
                  <View className="flex-row items-center mb-4">
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 9999,
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginRight: 12,
                        backgroundColor: midnightEmber.accent[100],
                      }}
                    >
                      <Ionicons name="information-circle" size={20} color={midnightEmber.accent[500]} />
                    </View>
                    <Text variant="h3" color="inverse">
                      {t('onboarding.vehicle_details_title', { defaultValue: 'Detalles del vehículo' })}
                    </Text>
                  </View>
                </AnimatedCard>

                <AnimatedCard delay={300} duration={400}>
                  <Card
                    forceDark
                    variant="filled"
                    padding="lg"
                    className="mb-5"
                    style={{ backgroundColor: midnightEmber.map.bg.surface }}
                  >
                    <View ref={fieldRef('make')} collapsable={false}>
                      <Input ref={inputRef('make')} label={t('onboarding.vehicle_make')} placeholder={example ? t('profile.vehicle_example', { value: example.make }) : t('onboarding.vehicle_make_placeholder')} value={make} onChangeText={setMake} error={shownErrors.make} variant="dark" />
                    </View>
                    <View ref={fieldRef('model')} collapsable={false}>
                      <Input ref={inputRef('model')} label={t('onboarding.vehicle_model')} placeholder={example ? t('profile.vehicle_example', { value: example.model }) : t('onboarding.vehicle_model_placeholder', { defaultValue: 'Ej: YBR 125, Piaggio, Geely...' })} value={model} onChangeText={setModel} error={shownErrors.model} variant="dark" />
                    </View>
                    <View className="flex-row gap-3">
                      {!isBicycle && (
                      <View className="flex-1">
                        <View ref={fieldRef('year')} collapsable={false}>
                          <Input ref={inputRef('year')} label={t('onboarding.vehicle_year')} placeholder="2024" keyboardType="number-pad" value={year} onChangeText={setYear} error={shownErrors.year} variant="dark" />
                        </View>
                      </View>
                      )}
                      <View className="flex-1">
                        <View ref={fieldRef('color')} collapsable={false}>
                          <Input ref={inputRef('color')} label={t('onboarding.vehicle_color')} placeholder={t('onboarding.vehicle_color_placeholder', { defaultValue: 'Azul' })} value={color} onChangeText={setColor} error={shownErrors.color} variant="dark" />
                        </View>
                      </View>
                    </View>
                    {!isBicycle && (
                    <>
                    <View ref={fieldRef('plate')} collapsable={false}>
                      <PlateField
                        inputRef={inputRef('plate')}
                        type={vehicleType}
                        plate={plateNumber}
                        hasPlate={hasPlate}
                        onChangePlate={setPlateNumber}
                        onChangeHasPlate={setHasPlate}
                        error={shownErrors.plate}
                        variant="dark"
                      />
                    </View>

                    {/* Capacity + Passengers */}
                    <View className="flex-row items-center gap-3">
                      <View className="flex-1">
                        <View ref={fieldRef('capacity')} collapsable={false}>
                        <Input
                          ref={inputRef('capacity')}
                          label={t('onboarding.max_passengers')}
                          placeholder={String(selectedConfig?.defaultCapacity || 4)}
                          keyboardType="number-pad"
                          value={capacity}
                          onChangeText={setCapacity}
                          error={shownErrors.capacity}
                          editable={vehicleType !== 'moto'}
                          variant="dark"
                        />
                        </View>
                      </View>
                      <View className="items-center pt-4">
                        <Ionicons name="people" size={24} color={midnightEmber.map.text.tertiary} />
                      </View>
                    </View>
                    {vehicleType === 'moto' ? (
                      <SportMotoField checked={sport} onChange={setSport} variant="dark" />
                    ) : null}
                    </>
                    )}
                  </Card>
                </AnimatedCard>

                {/* ─── Section: Cargo / Delivery ─── */}
                <AnimatedCard delay={400} duration={400}>
                  <Card forceDark variant="surface" padding="lg" className="mb-5">
                    <View className="flex-row items-center justify-between mb-3">
                      <View className="flex-row items-center flex-1">
                        <View
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 9999,
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginRight: 8,
                            backgroundColor: midnightEmber.accent[100],
                          }}
                        >
                          <Ionicons name="cube" size={16} color={midnightEmber.accent[500]} />
                        </View>
                        <View className="flex-1">
                          <Text variant="body" color="inverse" className="font-semibold">
                            {t('onboarding.accepts_deliveries')}
                          </Text>
                        </View>
                      </View>
                      {!isBicycle && (
                      <Switch
                        value={acceptsCargo}
                        onValueChange={setAcceptsCargo}
                        accessibilityLabel={t('onboarding.accepts_deliveries')}
                      />
                      )}
                    </View>

                    {acceptsCargo && (
                      <View className="mt-2">
                        <View ref={fieldRef('cargo_weight')} collapsable={false}>
                        <Input
                          ref={inputRef('cargo_weight')}
                          label={t('onboarding.max_cargo_weight')}
                          placeholder={isBicycle ? String(BICYCLE_MAX_WEIGHT_KG) : '100'}
                          keyboardType="numeric"
                          value={maxCargoWeight}
                          onChangeText={setMaxCargoWeight}
                          error={shownErrors.cargo_weight}
                          variant="dark"
                        />
                        </View>

                        <Text variant="bodySmall" color="secondary" className="mb-2 mt-1" style={{ color: midnightEmber.map.text.secondary }}>
                          {t('onboarding.cargo_dimensions')}
                        </Text>
                        <View className="flex-row gap-2 mb-3">
                          <View className="flex-1">
                            <Input accessibleName={t('onboarding.cargo_length_name')} placeholder={t('onboarding.cargo_length_placeholder', { defaultValue: 'L (cm)' })} keyboardType="numeric" value={maxCargoLength} onChangeText={setMaxCargoLength} variant="dark" />
                          </View>
                          <View className="flex-1">
                            <Input accessibleName={t('onboarding.cargo_width_name')} placeholder={t('onboarding.cargo_width_placeholder', { defaultValue: 'A (cm)' })} keyboardType="numeric" value={maxCargoWidth} onChangeText={setMaxCargoWidth} variant="dark" />
                          </View>
                          <View className="flex-1">
                            <Input accessibleName={t('onboarding.cargo_height_name')} placeholder={t('onboarding.cargo_height_placeholder', { defaultValue: 'H (cm)' })} keyboardType="numeric" value={maxCargoHeight} onChangeText={setMaxCargoHeight} variant="dark" />
                          </View>
                        </View>

                        <Text variant="bodySmall" color="secondary" className="mb-2" style={{ color: midnightEmber.map.text.secondary }}>
                          {t('onboarding.cargo_categories')}
                        </Text>
                        <View ref={fieldRef('cargo_categories')} collapsable={false} className="flex-row flex-wrap gap-2 mb-1">
                          {PACKAGE_CATEGORIES.map((cat) => {
                            const selected = acceptedCategories.includes(cat);
                            return (
                              <Pressable
                                key={cat}
                                onPress={() => {
                                  setAcceptedCategories((prev) =>
                                    selected ? prev.filter((c) => c !== cat) : [...prev, cat],
                                  );
                                }}
                                style={{
                                  paddingHorizontal: 14,
                                  paddingVertical: 8,
                                  borderRadius: 20,
                                  borderWidth: 1,
                                  borderColor: selected ? midnightEmber.accent[500] : midnightEmber.map.bg.elevated,
                                  backgroundColor: selected ? midnightEmber.accent.glow : midnightEmber.map.bg.surface,
                                }}
                              >
                                <Text
                                  variant="bodySmall"
                                  style={{ color: selected ? midnightEmber.accent[500] : midnightEmber.map.text.tertiary }}
                                >
                                  {PACKAGE_CATEGORY_LABELS[cat]?.es ?? cat}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                        {shownErrors.cargo_categories ? (
                          <Text variant="caption" color="error" style={{ color: colors.error.onDark }} className="mt-1">{shownErrors.cargo_categories}</Text>
                        ) : null}
                      </View>
                    )}
                  </Card>
                </AnimatedCard>
              </>
            )}

            {/* ─── Next Button ─── */}
            <AnimatedCard delay={500} duration={400}>
              <View className="mt-2 mb-8">
                <Button
                  title={t('common:next', { defaultValue: 'Siguiente' })}
                  size="lg"
                  fullWidth
                  onPress={handleNext}
                  forceDark
                  disabled={!!nextDisabledReason}
                  disabledReason={nextDisabledReason}
                />
              </View>
            </AnimatedCard>

            {/* BUG-299: escape hatch — driver can switch accounts at any
                onboarding step. Without this they're trapped after OTP. */}
            <SwitchAccountFooter />
          </View>
          </View>
        </ScrollView>
      </View>
    </Screen>
  );
}
