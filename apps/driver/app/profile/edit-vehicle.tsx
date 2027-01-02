import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, Alert } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import { requiredDocumentTypes, vehicleChangeNeedsReview } from '@tricigo/utils';
import type { DocumentType, Vehicle } from '@tricigo/types';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { changeWorkVehicle } from '@/services/workVehicle';
import {
  VehicleFields,
  EMPTY_VEHICLE_FIELDS,
  validateVehicleFields,
  liveFieldErrors,
  VEHICLE_FIELD_KEYS,
  vehicleNumbers,
  isBicycleFields,
  type VehicleFieldsValue,
} from '@/components/vehicle/VehicleFields';
import { vehicleChoices } from '@/components/vehicle/vehicleConfigs';
import { useBicycleSupported } from '@/hooks/useBicycleSupported';
import { usePhotoSlots, type PhotoSlot } from '@/components/vehicle/usePhotoSlots';
import { PhotoSlotRow } from '@/components/vehicle/PhotoSlotRow';
import { platePayload, plateFormState } from '@/lib/vehiclePlate';
import { sportPayload } from '@/components/vehicle/SportMotoField';
import type { VehicleSportStatus } from '@tricigo/types';
import { vehicleErrorText } from '@/lib/vehicleLabel';

const RECOVERY_FLOW = 'edit-vehicle-photo';

/** The ride states in which the vehicle the driver works with cannot change its type or plate. */
const TRIP_IN_PROGRESS = new Set(['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']);

// ── Photo doc types ───────────────────────────────────────────────────────────
interface PhotoDoc extends PhotoSlot {
  type: DocumentType;
  icon: 'car' | 'document-text' | 'id-card';
}

const INITIAL_PHOTOS: PhotoDoc[] = [
  { type: 'vehicle_photo', icon: 'car', uri: null, documentId: null, uploading: false, uploaded: false, error: null },
  { type: 'vehicle_registration', icon: 'document-text', uri: null, documentId: null, uploading: false, uploaded: false, error: null },
  { type: 'drivers_license', icon: 'id-card', uri: null, documentId: null, uploading: false, uploaded: false, error: null },
];

/** The photos that belong to the vehicle (00745 ties them to its id); the license is the driver's. */
const VEHICLE_DOCUMENTS = new Set<DocumentType>(['vehicle_photo', 'vehicle_registration', 'operating_license']);

/**
 * Edit one of the driver's vehicles: `?vehicleId=` from "Mis vehículos", else
 * the one he works with. A new type or plate sends that vehicle back to review
 * (00745), so the screen asks first.
 */
export default function EditVehicleScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const { t: tc } = useTranslation('common');
  const { vehicleId: vehicleIdParam } = useLocalSearchParams<{ vehicleId?: string }>();
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const driverId = useDriverStore((s) => s.profile?.id);
  const driverStatus = useDriverStore((s) => s.profile?.status);
  const isOnline = useDriverStore((s) => s.isOnline);
  const tripStatus = useDriverRideStore((s) => s.activeTrip?.status);
  const onTrip = !!tripStatus && TRIP_IN_PROGRESS.has(tripStatus);
  // Type and plate as loaded, and whether it is the vehicle he works with.
  const savedRef = useRef<{ type: string; plate: string; hasPlate: boolean; chosen: boolean; approved: boolean } | null>(null);

  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [fields, setFields] = useState<VehicleFieldsValue>(EMPTY_VEHICLE_FIELDS);
  const [savedSport, setSavedSport] = useState<{ status: VehicleSportStatus | null; reason: string | null }>();
  // Bound to the vehicle this screen opened: a photo recovered after Android killed the app goes
  // back only to that vehicle's form, never to another one's (00745).
  /** This save asks for a review of the mark: a new one, or one that was not approved. */
  const asksForSport = fields.type === 'moto' && fields.sport && savedSport?.status !== 'approved' && savedSport?.status !== 'pending';
  /** This save takes an approved mark off a moto that stays one. */
  const dropsSport = fields.type === 'moto' && !fields.sport && savedSport?.status === 'approved';
  const { photos, setPhotos, choosePhotoSource, uploadMissing } = usePhotoSlots<PhotoDoc>(RECOVERY_FLOW, INITIAL_PHOTOS, vehicleId);
  // TG-4: the bicycle only once the server takes it, or when it is already this vehicle; a bicycle
  // needs only its own photo.
  const bicycleSupported = useBicycleSupported();
  const isPhotoNeeded = (photo: PhotoDoc) => requiredDocumentTypes(fields.type).includes(photo.type);
  // An approved vehicle that keeps its type and plate is not reviewed again, so a photo is welcome but not asked for.
  // Only a moto that is marked as a sport one is reviewed, by its own photo. Every save asked for the three, also to
  // take that mark off.
  const keepsApproval = (): boolean => {
    const saved = savedRef.current;
    return !!saved?.approved && !!fields.type
      && !vehicleChangeNeedsReview(saved, { type: fields.type, plate: platePayload(fields.plate, fields.hasPlate, fields.type).plate_number });
  };
  const isPhotoRequired = (photo: PhotoDoc) => isPhotoNeeded(photo) && (!keepsApproval() || (asksForSport && photo.type === 'vehicle_photo'));

  // UI state
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Load the vehicle. Returns its id (or null).
  //
  // This used to swallow a failed getVehicle() and release the loading gate
  // anyway, leaving the whole form rendered with vehicleId=null, and "Guardar"
  // did nothing at all. On Cuban connections one failed GET was enough. Same
  // fix as profile/cargo-settings.tsx.
  const loadVehicle = useCallback(async (): Promise<string | null> => {
    if (!driverId) return null;
    try {
      const v: Vehicle | null = vehicleIdParam
        ? (await driverService.getVehicles(driverId)).find((x) => x.id === vehicleIdParam) ?? null
        : await driverService.getVehicle(driverId);
      if (v) {
        const plate = plateFormState(v);
        setVehicleId(v.id);
        setFields({
          type: v.type,
          make: v.make,
          model: v.model,
          year: String(v.year),
          color: v.color,
          plate: plate.plate,
          hasPlate: plate.hasPlate,
          capacity: String(v.capacity),
          sport: v.sport_status != null,
        });
        setSavedSport({ status: v.sport_status ?? null, reason: v.sport_reason ?? null });
        savedRef.current = { type: v.type, plate: v.plate_number, hasPlate: plate.hasPlate, chosen: v.is_active, approved: v.review_status === 'approved' };
      } else if (vehicleIdParam) {
        // Deleted, or not his: nothing to edit here.
        Alert.alert('', t('vehicles.not_found', { defaultValue: 'No encontramos ese vehículo en tu cuenta.' }), [
          { text: 'OK', onPress: () => router.back() },
        ]);
      }
      return v?.id ?? null;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, [driverId, vehicleIdParam, t]);

  useEffect(() => {
    void loadVehicle();
  }, [loadVehicle]);

  const photoLabel = (photo: PhotoDoc): string => {
    switch (photo.type) {
      case 'vehicle_photo':
        return t('profile.vehicle_photo_label', { defaultValue: 'Foto del vehículo' });
      case 'vehicle_registration':
        return fields.hasPlate
          ? t('profile.plate_photo', { defaultValue: 'Foto de matrícula' })
          : t('vehicles.doc_registration_no_plate', { defaultValue: 'Circulación o factura de compra' });
      default:
        return t('profile.license_photo', { defaultValue: 'Licencia de conducir' });
    }
  };

  // TG-337: a flagged field loses its error as soon as its value is right (a plate kept as saved
  // included); the photos error stays until the next "Guardar".
  const shownErrors = liveFieldErrors(errors, validateVehicleFields(fields, t, savedRef.current), VEHICLE_FIELD_KEYS);

  // ── Validation ────────────────────────────────────────────────────────────
  const validate = (): boolean => {
    const e = validateVehicleFields(fields, t, savedRef.current);
    // The photos this save needs: the three, or only its own for a bicycle (TG-4) or a sport mark.
    if (!photos.filter(isPhotoRequired).every((p) => p.uri)) {
      e.photos = photos.filter(isPhotoRequired).length === 1
        ? isBicycleFields(fields) ? t('profile.bicycle_photo_required') : t('vehicles.sport_photo_required')
        : t('profile.all_photos_required', { defaultValue: 'Debes subir las 3 fotos de verificación' });
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!driverId || !fields.type) return;
    if (!validate()) return;

    // If the vehicle never loaded, retry once here rather than returning in
    // silence: otherwise the button looks dead. Mirrors cargo-settings.
    let vId = vehicleId;
    if (!vId) {
      vId = await loadVehicle();
      if (!vId) {
        Alert.alert(
          t('profile.vehicle_load_failed_title', { defaultValue: 'No se pudo cargar tu vehículo' }),
          t('profile.vehicle_load_failed_body', {
            defaultValue: 'Revisa tu conexión e inténtalo de nuevo. Si acabas de registrarte, espera la aprobación de tu vehículo.',
          }),
        );
        return;
      }
    }

    // A new type or plate sends this vehicle back to review (00745): say so before saving.
    const saved = savedRef.current;
    const plate = platePayload(fields.plate, fields.hasPlate, fields.type);
    const changesTypeOrPlate = saved !== null
      && vehicleChangeNeedsReview(saved, { type: fields.type, plate: plate.plate_number });
    // A suspended driver cannot change them at all (vehicle_change_while_suspended): say it before
    // uploading the photos, as the trip and online checks below do.
    if (changesTypeOrPlate && driverStatus === 'suspended') {
      Alert.alert('', t('vehicles.change_suspended', {
        defaultValue: 'Tu cuenta está suspendida: para cambiar el tipo o la chapa del vehículo, escribe a soporte.',
      }));
      return;
    }
    const needsReview = driverStatus === 'approved' && changesTypeOrPlate;
    if (!needsReview) {
      if (!dropsSport) {
        await saveVehicle(vId, false);
        return;
      }
      // An approved mark that goes off comes back only through another review.
      const sameId = vId;
      Alert.alert(t('vehicles.sport_off_title'), t('vehicles.sport_off_body'), [
        { text: tc('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        { text: t('vehicles.sport_off_ok'), onPress: () => { void saveVehicle(sameId, false); } },
      ]);
      return;
    }
    // The server refuses it for the vehicle he works with while online or on a
    // trip; say it before uploading three photos for nothing.
    if (saved?.chosen && (onTrip || isOnline)) {
      Alert.alert(
        '',
        onTrip
          ? t('vehicles.change_trip_hint', {
              defaultValue: 'Termina el viaje en curso antes de cambiar el tipo o la chapa del vehículo.',
            })
          : t('vehicles.change_offline_hint', {
              defaultValue: 'Desconéctate antes de cambiar el tipo o la chapa del vehículo con el que trabajas.',
            }),
      );
      return;
    }
    const confirmedId = vId;
    Alert.alert(
      t('profile.vehicle_review_confirm_title', { defaultValue: '¿Cambiar el tipo o la chapa?' }),
      t('profile.vehicle_review_confirm_body', {
        defaultValue: 'Este vehículo vuelve a revisión: mientras tanto no podrás trabajar con él.',
      }),
      [
        { text: tc('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('profile.vehicle_review_confirm_ok', { defaultValue: 'Enviar a revisión' }),
          onPress: () => { void saveVehicle(confirmedId, true); },
        },
      ],
    );
  };

  const saveVehicle = async (vId: string, needsReview: boolean) => {
    if (!driverId || !fields.type) return;
    setSaving(true);
    try {
      // 1. Upload the verification photos still missing: the vehicle's with its id, the license
      // without. A retry keeps each photo's document id, so none is saved twice.
      // A photo picked during the upload is uploaded too, and each upload is bound to its photo.
      const failed = await uploadMissing((photo) => driverService.uploadDocument(
        driverId,
        photo.type,
        photo.uri!,
        `${photo.type}.jpg`,
        'image/jpeg',
        VEHICLE_DOCUMENTS.has(photo.type) ? vId : undefined,
        photo.documentId!,
      ), isPhotoNeeded);
      if (failed) {
        setPhotos((prev) => prev.map((p) =>
          p.documentId === failed.slot.documentId ? { ...p, error: tc('errors.generic') } : p,
        ));
        setSaving(false);
        Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), tc('errors.generic'));
        return;
      }

      // 2. Update vehicle data
      const plate = platePayload(fields.plate, fields.hasPlate, fields.type);
      const update = () => driverService.updateVehicle(vId, {
        type: fields.type!,
        make: fields.make.trim(),
        model: fields.model.trim(),
        ...vehicleNumbers(fields),
        color: fields.color.trim(),
        ...plate,
        ...sportPayload(fields.type, fields.sport),
      });
      // The next accept announces the vehicle as it is now; one that went back
      // to review is not the one he works with any more (the server un-chose it).
      const updated = savedRef.current?.chosen
        ? await changeWorkVehicle(driverId, update, (v) => (v.is_active ? v : null))
        : await update();
      savedRef.current = { type: fields.type, plate: plate.plate_number, hasPlate: plate.has_plate, chosen: updated.is_active, approved: updated.review_status === 'approved' };
      setSavedSport({ status: updated.sport_status ?? null, reason: null });

      Alert.alert(
        '',
        needsReview
          ? t('profile.vehicle_review_sent', {
              defaultValue: 'Enviamos el cambio a revisión. Te avisamos cuando lo aprobemos.',
            })
          // Asked now, or approved before and sent back by a new make, model or photo (00856).
          : savedSport?.status !== 'pending' && updated.sport_status === 'pending'
            ? t('vehicles.sport_sent')
            : t('profile.vehicle_update_success', { defaultValue: 'Vehículo actualizado.' }),
        [{ text: 'OK', onPress: () => router.back() }],
      );
    } catch (err) {
      Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), vehicleErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen scroll bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }}>
      <View className="pt-4">
        {/* Header */}
        <ProfileScreenHeader
          title={t('profile.edit_vehicle_title', { defaultValue: 'Editar vehículo' })}
          onBack={() => router.back()}
        />

        {loading ? (
          <View className="items-center py-20">
            <Text variant="body" color="secondary">...</Text>
          </View>
        ) : (
          <>
            <VehicleFields
              value={fields}
              onChange={(patch) => setFields((prev) => ({ ...prev, ...patch }))}
              errors={shownErrors}
              choices={vehicleChoices(bicycleSupported, savedRef.current?.type)}
              typeLocked={saving}
              savedSport={savedSport}
            />

            {/* ── Verification Photos ── */}
            <Card theme="light" variant="filled" padding="md" className="mb-6 bg-white">
              <View className="flex-row items-center mb-2">
                <Ionicons name="camera-outline" size={20} color={midnightEmber.accent[500]} />
                <Text variant="body" color="primary" className="ml-2 font-semibold">
                  {t('profile.verification_photos', { defaultValue: 'Fotos de verificación' })}
                </Text>
              </View>
              <Text variant="caption" color="secondary" className="mb-4">
                {!keepsApproval()
                  ? t('profile.verification_photos_desc', { defaultValue: 'Sube las fotos requeridas para verificar el cambio' })
                  : asksForSport ? t('vehicles.photos_for_sport') : t('vehicles.photos_optional')}
              </Text>

              {photos.map((photo, index) => isPhotoNeeded(photo) && (
                <PhotoSlotRow
                  key={photo.type}
                  label={photoLabel(photo)}
                  icon={photo.icon}
                  slot={photo}
                  optional={!isPhotoRequired(photo)}
                  onPress={() => choosePhotoSource(index, photoLabel(photo))}
                />
              ))}

              {shownErrors.photos ? (
                <Text variant="caption" style={{ color: colors.error.dark }} className="mt-1">{shownErrors.photos}</Text>
              ) : null}
            </Card>

            {/* Save */}
            <Button
              title={t('profile.cargo_save', { defaultValue: 'Guardar configuración' })}
              onPress={handleSave}
              loading={saving}
              fullWidth
              size="lg"
            />
          </>
        )}
      </View>
      </View>
    </Screen>
  );
}
