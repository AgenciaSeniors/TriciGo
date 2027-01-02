import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Alert } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import { requiredDocumentTypes } from '@tricigo/utils';
import type { DocumentType } from '@tricigo/types';
import { useDriverStore } from '@/stores/driver.store';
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
import { platePayload } from '@/lib/vehiclePlate';
import { sportPayload } from '@/components/vehicle/SportMotoField';
import { vehicleErrorText } from '@/lib/vehicleLabel';
import { isMissingUploadFileError } from '@/lib/documentUploadError';
import { newUuid } from '@/lib/device';
import { newestLicenseStands } from '@/components/vehicle/licenseOnFile';

const RECOVERY_FLOW = 'add-vehicle-photo';

interface DocSlot extends PhotoSlot {
  type: DocumentType;
  icon: 'car' | 'document-text' | 'ribbon-outline';
  optional: boolean;
}

/**
 * His ID is on file already, and his driver's license unless he signed up with a bicycle (TG-4): a new
 * vehicle brings its own papers, and the license only when it is missing.
 */
const INITIAL_DOCS: DocSlot[] = [
  { type: 'vehicle_photo', icon: 'car', optional: false, uri: null, documentId: null, uploading: false, uploaded: false, error: null },
  { type: 'vehicle_registration', icon: 'document-text', optional: false, uri: null, documentId: null, uploading: false, uploaded: false, error: null },
  { type: 'operating_license', icon: 'ribbon-outline', optional: true, uri: null, documentId: null, uploading: false, uploaded: false, error: null },
  // Last: a photo picked before Android killed the app comes back by its slot's position.
  { type: 'drivers_license', icon: 'document-text', optional: false, uri: null, documentId: null, uploading: false, uploaded: false, error: null },
];

/**
 * 00745: an approved driver adds a vehicle (up to three). It is registered not
 * chosen and waits for its own review; its documents go with its id. If a
 * document fails to upload, the vehicle stays and "Enviar a revisión" uploads
 * only the documents still missing. The app chooses the ids, so a retry after
 * an answer that got lost finds what was saved instead of saving it again.
 */
export default function AddVehicleScreen() {
  const { t } = useTranslation('driver');
  const isDark = usePageScheme() === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const driverId = useDriverStore((s) => s.profile?.id);

  const [fields, setFields] = useState<VehicleFieldsValue>(EMPTY_VEHICLE_FIELDS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const { photos, setPhotos, choosePhotoSource, uploadMissing } = usePhotoSlots<DocSlot>(RECOVERY_FLOW, INITIAL_DOCS);
  // TG-4: the bicycle only once the server takes it; it brings only its own photo.
  const bicycleSupported = useBicycleSupported();
  const isBicycle = isBicycleFields(fields);
  // Whether his newest driver's license stands (not rejected); null while asking or when the answer
  // did not come. The reviewer approves a motor vehicle only with that license verified (00782).
  const [hasLicense, setHasLicense] = useState<boolean | null>(null);
  const loadLicense = useCallback(async (): Promise<boolean | null> => {
    if (!driverId) return null;
    try {
      const found = newestLicenseStands(await driverService.getDocuments(driverId));
      setHasLicense(found);
      return found;
    } catch {
      return null;
    }
  }, [driverId]);
  useEffect(() => { void loadLicense(); }, [loadLicense]);
  const docShown = (doc: DocSlot, license: boolean | null) =>
    doc.type === 'drivers_license'
      ? !isBicycle && license === false
      : !isBicycle || requiredDocumentTypes(fields.type).includes(doc.type);
  const isDocShown = (doc: DocSlot) => docShown(doc, hasLicense);
  // The id of the new vehicle, and the fields of every attempt to register it.
  const vehicleId = useRef(newUuid());
  const sent = useRef<string[]>([]);
  // Once registered: the fields the server has, or null if an attempt that got
  // no answer sent others. A retry saves them again only if they changed.
  const registered = useRef<{ saved: string | null } | null>(null);

  const docLabel = (doc: DocSlot): string => {
    switch (doc.type) {
      case 'drivers_license':
        return t('vehicles.doc_drivers_license', { defaultValue: 'Licencia de conducción' });
      case 'vehicle_photo':
        return t('vehicles.doc_photo', { defaultValue: 'Foto del vehículo' });
      case 'vehicle_registration':
        return fields.hasPlate
          ? t('vehicles.doc_registration', { defaultValue: 'Circulación' })
          : t('vehicles.doc_registration_no_plate', { defaultValue: 'Circulación o factura de compra' });
      default:
        return t('vehicles.doc_operating_license', {
          defaultValue: 'Licencia operativa (si tu vehículo la necesita)',
        });
    }
  };

  // TG-337: a flagged field loses its error as soon as its value is right, also when an older
  // "Enviar a revisión" writes its errors after the driver kept typing.
  const shownErrors = liveFieldErrors(errors, validateVehicleFields(fields, t), VEHICLE_FIELD_KEYS);

  const updateFields = (patch: Partial<VehicleFieldsValue>) => {
    setFields((prev) => ({ ...prev, ...patch }));
  };

  const submit = async () => {
    if (!driverId || submitting.current) return;
    // Locked from the first instant, before any wait (the license may be read again): the type
    // cannot change and a second tap does nothing until this ends (TG-4, Codex review of #1551).
    submitting.current = true;
    setSaving(true);
    try {
      const e = validateVehicleFields(fields, t);
      // A motor vehicle: if the license could not be read, ask again now rather than guess.
      const license = isBicycle || hasLicense !== null ? hasLicense : await loadLicense();
      if (!isBicycle && license === null) {
        setErrors({ ...e, photos: t('vehicles.license_unknown', {
          defaultValue: 'No pudimos comprobar tu licencia de conducción. Revisa tu conexión y vuelve a intentarlo.',
        }) });
        return;
      }
      const shown = (doc: DocSlot) => docShown(doc, license);
      if (photos.some((doc) => shown(doc) && !doc.optional && !doc.uri)) {
        e.photos = isBicycle
          ? t('profile.bicycle_photo_required')
          : photos.some((doc) => doc.type === 'drivers_license' && shown(doc) && !doc.uri)
            ? t('vehicles.license_required', { defaultValue: 'Sube también tu licencia de conducción.' })
            : t('vehicles.docs_required', { defaultValue: 'Sube la foto del vehículo y la circulación.' });
      }
      setErrors(e);
      if (Object.keys(e).length > 0) return;

      const details = {
        type: fields.type!,
        make: fields.make.trim(),
        model: fields.model.trim(),
        ...vehicleNumbers(fields),
        color: fields.color.trim(),
        ...platePayload(fields.plate, fields.hasPlate, fields.type),
        ...sportPayload(fields.type, fields.sport),
      };
      const saved = JSON.stringify(details);
      if (!registered.current) {
        sent.current.push(saved);
        await driverService.registerVehicle({
          id: vehicleId.current,
          driver_id: driverId,
          ...details,
          accepts_cargo: false,
          max_cargo_weight_kg: null,
          max_cargo_length_cm: null,
          max_cargo_width_cm: null,
          max_cargo_height_cm: null,
          accepted_cargo_categories: [],
          // The server keeps it not chosen until a reviewer approves it.
          is_active: false,
          photo_url: null,
        });
        registered.current = { saved: sent.current.every((x) => x === saved) ? saved : null };
      }
      if (registered.current.saved !== saved) {
        await driverService.updateVehicle(vehicleId.current, details);
        registered.current = { saved };
      }

      // The photos as they are now, also one picked during the upload; each upload is bound to its photo.
      // The license is the driver's, not the vehicle's: it goes without the vehicle id.
      const failed = await uploadMissing((doc) => driverService.uploadDocument(
        driverId, doc.type, doc.uri!, `${doc.type}.jpg`, 'image/jpeg',
        doc.type === 'drivers_license' ? undefined : vehicleId.current, doc.documentId!,
      ), shown);
      if (failed) {
        const message = vehicleErrorText(failed.error, t);
        setPhotos((prev) => prev.map((p) => (p.documentId === failed.slot.documentId ? { ...p, error: message } : p)));
        Alert.alert('', t(isMissingUploadFileError(failed.error) ? 'vehicles.upload_file_missing' : 'vehicles.upload_failed', {
          doc: docLabel(failed.slot),
        }));
        return;
      }

      Alert.alert(
        '',
        t('vehicles.submitted', { defaultValue: 'Tu vehículo quedó en revisión. Te avisaremos cuando lo aprobemos.' }),
        [{ text: t('common:ok', { defaultValue: 'Aceptar' }), onPress: () => router.back() }],
      );
    } catch (err) {
      Alert.alert('', vehicleErrorText(err, t));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <Screen scroll bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER }}>
        <View className="pt-4">
          <ProfileScreenHeader
            title={t('vehicles.add', { defaultValue: 'Agregar vehículo' })}
            onBack={() => router.back()}
          />

          <VehicleFields
            value={fields}
            onChange={updateFields}
            errors={shownErrors}
            choices={vehicleChoices(bicycleSupported)}
            typeLocked={saving}
          />

          <Card theme="light" variant="filled" padding="md" className="mb-6 bg-white">
            <View className="flex-row items-center mb-2">
              <Ionicons name="camera-outline" size={20} color={midnightEmber.accent[500]} />
              <Text variant="body" color="primary" className="ml-2 font-semibold">
                {t('vehicles.add_docs_title', { defaultValue: 'Documentos del vehículo' })}
              </Text>
            </View>
            <Text variant="caption" color="secondary" className="mb-4">
              {hasLicense === false
                ? t('vehicles.add_docs_subtitle_id_only', { defaultValue: 'Tu carné ya lo tenemos.' })
                : t('vehicles.add_docs_subtitle', {
                  defaultValue: 'Tu licencia de conducción y tu carné ya los tenemos.',
                })}
            </Text>

            {photos.map((doc, index) => isDocShown(doc) && (
              <PhotoSlotRow
                key={doc.type}
                label={docLabel(doc)}
                icon={doc.icon}
                slot={doc}
                optional={doc.optional}
                onPress={() => choosePhotoSource(index, docLabel(doc))}
              />
            ))}

            {shownErrors.photos ? (
              <Text variant="caption" style={{ color: colors.error.dark }} className="mt-1">{shownErrors.photos}</Text>
            ) : null}
          </Card>

          <Button
            title={t('vehicles.submit', { defaultValue: 'Enviar a revisión' })}
            onPress={() => { void submit(); }}
            loading={saving}
            fullWidth
            size="lg"
          />
        </View>
      </View>
    </Screen>
  );
}
