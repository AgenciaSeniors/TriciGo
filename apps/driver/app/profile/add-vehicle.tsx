import React, { useRef, useState } from 'react';
import { View, Alert, useColorScheme } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import type { DocumentType } from '@tricigo/types';
import { useDriverStore } from '@/stores/driver.store';
import {
  VehicleFields,
  EMPTY_VEHICLE_FIELDS,
  validateVehicleFields,
  type VehicleFieldsValue,
} from '@/components/vehicle/VehicleFields';
import { usePhotoSlots, type PhotoSlot } from '@/components/vehicle/usePhotoSlots';
import { PhotoSlotRow } from '@/components/vehicle/PhotoSlotRow';
import { platePayload } from '@/lib/vehiclePlate';
import { vehicleErrorText } from '@/lib/vehicleLabel';

const RECOVERY_FLOW = 'add-vehicle-photo';

interface DocSlot extends PhotoSlot {
  type: DocumentType;
  icon: 'car' | 'document-text' | 'ribbon-outline';
  optional: boolean;
}

/** The driver's license and his ID are on file already: a new vehicle brings its own papers. */
const INITIAL_DOCS: DocSlot[] = [
  { type: 'vehicle_photo', icon: 'car', optional: false, uri: null, uploading: false, uploaded: false, error: null },
  { type: 'vehicle_registration', icon: 'document-text', optional: false, uri: null, uploading: false, uploaded: false, error: null },
  { type: 'operating_license', icon: 'ribbon-outline', optional: true, uri: null, uploading: false, uploaded: false, error: null },
];

/**
 * 00740: an approved driver adds a vehicle (up to three). It is registered not
 * chosen and waits for its own review; its documents go with its id. If a
 * document fails to upload, the vehicle stays and "Enviar a revisión" uploads
 * only the documents still missing.
 */
export default function AddVehicleScreen() {
  const { t } = useTranslation('driver');
  const isDark = useColorScheme() === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const driverId = useDriverStore((s) => s.profile?.id);

  const [fields, setFields] = useState<VehicleFieldsValue>(EMPTY_VEHICLE_FIELDS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { photos, setPhotos, choosePhotoSource } = usePhotoSlots<DocSlot>(RECOVERY_FLOW, INITIAL_DOCS);
  // The vehicle once registered, and the fields it was saved with: a retry
  // registers nothing new, and saves the fields again only if they changed.
  const registered = useRef<{ id: string; saved: string } | null>(null);

  const docLabel = (doc: DocSlot): string => {
    switch (doc.type) {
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

  const updateFields = (patch: Partial<VehicleFieldsValue>) => {
    setFields((prev) => ({ ...prev, ...patch }));
  };

  const submit = async () => {
    if (!driverId || saving) return;
    const e = validateVehicleFields(fields, t);
    if (photos.some((doc) => !doc.optional && !doc.uri)) {
      e.photos = t('vehicles.docs_required', { defaultValue: 'Sube la foto del vehículo y la circulación.' });
    }
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    setSaving(true);
    try {
      const details = {
        type: fields.type!,
        make: fields.make.trim(),
        model: fields.model.trim(),
        year: parseInt(fields.year, 10),
        color: fields.color.trim(),
        capacity: parseInt(fields.capacity, 10),
        ...platePayload(fields.plate, fields.hasPlate, fields.type),
      };
      const saved = JSON.stringify(details);
      let vehicleId = registered.current?.id ?? null;
      if (!vehicleId) {
        const vehicle = await driverService.registerVehicle({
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
        vehicleId = vehicle.id;
        registered.current = { id: vehicle.id, saved };
      } else if (registered.current?.saved !== saved) {
        await driverService.updateVehicle(vehicleId, details);
        registered.current = { id: vehicleId, saved };
      }

      for (let i = 0; i < photos.length; i++) {
        const doc = photos[i]!;
        if (!doc.uri || doc.uploaded) continue;
        setPhotos((prev) => prev.map((p, idx) => (idx === i ? { ...p, uploading: true, error: null } : p)));
        try {
          await driverService.uploadDocument(driverId, doc.type, doc.uri, `${doc.type}-${Date.now()}.jpg`, 'image/jpeg', vehicleId);
          setPhotos((prev) => prev.map((p, idx) => (idx === i ? { ...p, uploading: false, uploaded: true } : p)));
        } catch (err) {
          const message = vehicleErrorText(err, t);
          setPhotos((prev) => prev.map((p, idx) => (idx === i ? { ...p, uploading: false, error: message } : p)));
          Alert.alert('', t('vehicles.upload_failed', {
            doc: docLabel(doc),
            defaultValue: 'No se pudo subir: {{doc}}. Vuelve a intentarlo.',
          }));
          return;
        }
      }

      Alert.alert(
        '',
        t('vehicles.submitted', { defaultValue: 'Tu vehículo quedó en revisión. Te avisaremos cuando lo aprobemos.' }),
        [{ text: 'OK', onPress: () => router.back() }],
      );
    } catch (err) {
      Alert.alert('', vehicleErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen scroll bg={isDark ? 'dark' : 'white'} statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper }}>
        <View className="pt-4">
          <ProfileScreenHeader
            title={t('vehicles.add', { defaultValue: 'Agregar vehículo' })}
            onBack={() => router.back()}
          />

          <VehicleFields value={fields} onChange={updateFields} errors={errors} />

          <Card theme="light" variant="filled" padding="md" className="mb-6 bg-white">
            <View className="flex-row items-center mb-2">
              <Ionicons name="camera-outline" size={20} color={midnightEmber.accent[500]} />
              <Text variant="body" color="primary" className="ml-2 font-semibold">
                {t('vehicles.add_docs_title', { defaultValue: 'Documentos del vehículo' })}
              </Text>
            </View>
            <Text variant="caption" color="primary" className="opacity-40 mb-4">
              {t('vehicles.add_docs_subtitle', {
                defaultValue: 'Tu licencia de conducción y tu carné ya los tenemos.',
              })}
            </Text>

            {photos.map((doc, index) => (
              <PhotoSlotRow
                key={doc.type}
                label={docLabel(doc)}
                icon={doc.icon}
                slot={doc}
                optional={doc.optional}
                onPress={() => choosePhotoSource(index, docLabel(doc))}
              />
            ))}

            {errors.photos ? (
              <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="mt-1">{errors.photos}</Text>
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
