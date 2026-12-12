import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, Pressable, Alert, Image, Platform, useColorScheme } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import { compressDocument, formatSizeDelta } from '@/lib/compressDocument';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark } from '@tricigo/theme';
import { AppError, driverService } from '@tricigo/api';
import {
  BICYCLE_MAX_WEIGHT_KG,
  isUnreadablePickedPhoto,
  isValidPlateNumber,
  isValidVehicleYear,
  requiredDocumentTypes,
  vehicleChangeNeedsReview,
  vehicleNeedsPlate,
} from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { ensurePickerPermission } from '@/lib/ensurePickerPermission';
import { launchPickerWithRecovery, consumeRecoveredPickerAsset } from '@/lib/cameraRecovery';
import { useBicycleSupported } from '@/hooks/useBicycleSupported';
import type { VehicleType, DocumentType } from '@tricigo/types';

const RECOVERY_FLOW = 'edit-vehicle-photo';

// ── Vehicle type configs ──────────────────────────────────────────────────────
const VEHICLE_CONFIGS = [
  {
    vehicleType: 'triciclo' as VehicleType,
    label: 'Triciclo',
    defaultCapacity: 3,
    maxCapacity: 8,
    image: require('../../assets/vehicles/selection/triciclo.png'),
    accent: midnightEmber.accent[500],
  },
  {
    vehicleType: 'moto' as VehicleType,
    label: 'Moto',
    defaultCapacity: 1,
    maxCapacity: 1,
    image: require('../../assets/vehicles/selection/moto.png'),
    accent: midnightEmber.state.info,
  },
  {
    vehicleType: 'auto' as VehicleType,
    label: 'Auto',
    defaultCapacity: 4,
    maxCapacity: 16,
    // Web.docx 2026-05-08: "auto es el almendrón cubano". Mirror
    // onboarding/vehicle-info.tsx so the post-onboarding edit screen
    // shows the same Auto image as the registration step.
    image: require('../../assets/vehicles/selection/auto.png'),
    accent: midnightEmber.state.success,
  },
  {
    // 00263: 'confort' is now a first-class vehicle_type; this
    // selector mirrors the onboarding screen so a driver can
    // upgrade an existing 'auto' to 'confort' (or vice versa)
    // post-onboarding without losing the slug.
    vehicleType: 'confort' as VehicleType,
    label: 'Confort',
    defaultCapacity: 4,
    maxCapacity: 16,
    image: require('../../assets/vehicles/selection/confort.png'),
    accent: '#A855F7',
  },
  {
    // TG-4: only deliveries. A bicimoto is registered as a moto.
    vehicleType: 'bicicleta' as VehicleType,
    label: 'Bicicleta',
    defaultCapacity: 0,
    maxCapacity: 0,
    image: require('../../assets/vehicles/selection/bicicleta.png'),
    accent: midnightEmber.accent[500],
  },
];

// ── Photo doc types ───────────────────────────────────────────────────────────
interface PhotoDoc {
  type: DocumentType;
  labelKey: string;
  defaultLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
  uri: string | null;
  uploading: boolean;
  uploaded: boolean;
  error: string | null;
}

const INITIAL_PHOTOS: PhotoDoc[] = [
  { type: 'vehicle_photo', labelKey: 'driver:profile.vehicle_photo_label', defaultLabel: 'Foto del vehículo', icon: 'car', uri: null, uploading: false, uploaded: false, error: null },
  { type: 'vehicle_registration', labelKey: 'driver:profile.plate_photo', defaultLabel: 'Foto de matrícula', icon: 'document-text', uri: null, uploading: false, uploaded: false, error: null },
  { type: 'drivers_license', labelKey: 'driver:profile.license_photo', defaultLabel: 'Licencia de conducir', icon: 'id-card', uri: null, uploading: false, uploaded: false, error: null },
];

export default function EditVehicleScreen() {
  const { t } = useTranslation('driver');
  const { t: tc } = useTranslation('common');
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const driverId = useDriverStore((s) => s.profile?.id);
  const driverStatus = useDriverStore((s) => s.profile?.status);
  const setProfile = useDriverStore((s) => s.setProfile);
  const userId = useAuthStore((s) => s.user?.id);
  // Type and plate as loaded: changing either sends an approved driver back to
  // review (00650), so the screen asks first.
  const savedRef = useRef<{ type: string; plate: string } | null>(null);

  // Vehicle fields
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [vehicleType, setVehicleType] = useState<VehicleType | null>(null);
  // TG-4: the bicycle only once the server takes it (00748), or when it is already the vehicle.
  const bicycleSupported = useBicycleSupported();
  const vehicleChoices = VEHICLE_CONFIGS.filter(
    (c) => c.vehicleType !== 'bicicleta' || bicycleSupported === true || savedRef.current?.type === 'bicicleta',
  );
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [color, setColor] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [capacity, setCapacity] = useState('');

  // A bicycle has no plate, year or seats, and needs only its own photo.
  const isBicycle = !vehicleNeedsPlate(vehicleType);
  const savedPlate = isBicycle ? '' : plateNumber.trim().toUpperCase();

  // Verification photos
  const [photos, setPhotos] = useState<PhotoDoc[]>(INITIAL_PHOTOS);
  const isPhotoNeeded = (photo: PhotoDoc) => requiredDocumentTypes(vehicleType).includes(photo.type);

  // UI state
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Load current vehicle data. Returns the vehicle id (or null).
  //
  // This used to swallow a failed getVehicle() and release the loading gate
  // anyway, leaving the whole form rendered with vehicleId=null. `handleSave`
  // opens with `if (!vehicleId … ) return`, so the driver could pick a type,
  // retype make/model/year/colour/plate/capacity, attach all three photos,
  // press Guardar — and get nothing. No toast, no spinner, no error: the
  // button was simply dead. On Cuban connections one failed GET was enough.
  //
  // Same bug the sibling screen already fixed and documented in
  // profile/cargo-settings.tsx; this one never got the treatment.
  const loadVehicle = useCallback(async (): Promise<string | null> => {
    if (!driverId) return null;
    try {
      const v = await driverService.getVehicle(driverId);
      if (v) {
        setVehicleId(v.id);
        setVehicleType(v.type);
        setMake(v.make);
        setModel(v.model);
        setYear(v.year ? String(v.year) : '');
        setColor(v.color);
        setPlateNumber(v.plate_number);
        setCapacity(v.capacity ? String(v.capacity) : '');
        savedRef.current = { type: v.type, plate: v.plate_number };
      }
      return v?.id ?? null;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, [driverId]);

  useEffect(() => {
    void loadVehicle();
  }, [loadVehicle]);

  // ── Type selection ────────────────────────────────────────────────────────
  const handleTypeSelect = useCallback((config: typeof VEHICLE_CONFIGS[number]) => {
    setVehicleType(config.vehicleType);
    if (config.vehicleType === 'moto') {
      setCapacity('1');
    }
  }, []);

  // ── Photo picking ─────────────────────────────────────────────────────────
  // Shared tail of pickPhoto (compress + fill the slot) — also the re-entry
  // point for the recovery path after Android killed the app mid-capture.
  const applyPickedPhoto = useCallback(async (index: number, asset: ImagePicker.ImagePickerAsset) => {
    // Compress now (while the user is still looking at the picker) so
    // the subsequent save uploads a small file. Cuba connectivity:
    // 3 × 4 MB vehicle photos takes forever on edge/3G.
    const compressed = await compressDocument(asset.uri, asset.mimeType ?? 'image/jpeg');
    if (compressed.wasCompressed && compressed.originalBytes > 0) {
      Toast.show({
        type: 'info',
        text1: t('onboarding.document_compressed', { defaultValue: 'Imagen optimizada' }),
        text2: formatSizeDelta(compressed.originalBytes, compressed.compressedBytes),
        visibilityTime: 2000,
      });
    }
    setPhotos((prev) => prev.map((p, i) =>
      i === index ? { ...p, uri: compressed.uri, uploaded: false, error: null } : p,
    ));
  }, [t]);

  const pickPhoto = useCallback(async (index: number, source: 'camera' | 'gallery' = 'gallery') => {
    // Ask for the right permission first (Apple 2.1(a) — avoid the iOS
    // "Missing camera or camera roll permission" throw).
    const useCamera = source === 'camera' && Platform.OS !== 'web';
    if (!(await ensurePickerPermission(useCamera ? 'camera' : 'gallery', tc))) return;
    try {
      // Mark the launch so the relaunched app can recover the photo if the OS
      // kills our process while the camera/gallery is open (cameraRecovery.ts).
      const result = await launchPickerWithRecovery(RECOVERY_FLOW, { index: String(index) }, () =>
        useCamera
          ? ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 0.7,
              allowsEditing: false,
            })
          : ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.7,
              // Vehicle photos are rectangular — skip the forced OS square crop
              // (the crop window was too cramped to frame the whole vehicle).
              allowsEditing: false,
            }),
      );

      if (result.canceled || !result.assets?.[0]) return;
      await applyPickedPhoto(index, result.assets[0]);
    } catch (err) {
      Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), isUnreadablePickedPhoto(err) ? tc('errors.photo_unreadable') : tc('errors.generic'));
    }
  }, [tc, applyPickedPhoto]);

  // Recovery: if Android killed the app while the picker was open for one of
  // the 3 verification slots, restore the photo into its slot on remount.
  // consumeRecoveredPickerAsset is one-shot, so effect re-runs are no-ops.
  useEffect(() => {
    let cancelled = false;
    consumeRecoveredPickerAsset(RECOVERY_FLOW).then((rec) => {
      if (cancelled || !rec) return;
      const index = Number.parseInt(rec.meta.index ?? '', 10);
      if (!Number.isInteger(index) || index < 0 || index > 2) return;
      void applyPickedPhoto(index, rec.asset);
    });
    return () => { cancelled = true; };
  }, [applyPickedPhoto]);

  // Let the driver take the photo with the camera instead of the gallery. On many
  // Android phones the gallery is Google Photos, which fails to load on Cuba's
  // connection and shows "Se produjo un error, vuelve a intentarlo más tarde";
  // the camera bypasses it entirely.
  const choosePhotoSource = useCallback((index: number) => {
    Alert.alert(
      t('profile.vehicle_photo_label', { defaultValue: 'Foto del vehículo' }),
      t('onboarding.choose_photo_source', { defaultValue: '¿Cómo quieres agregar la foto?' }),
      [
        { text: t('onboarding.take_photo', { defaultValue: 'Tomar foto' }), onPress: () => pickPhoto(index, 'camera') },
        { text: t('onboarding.pick_from_gallery', { defaultValue: 'Seleccionar de galería' }), onPress: () => pickPhoto(index, 'gallery') },
        { text: t('common.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
      ],
    );
  }, [pickPhoto, t]);

  // ── Validation ────────────────────────────────────────────────────────────
  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!vehicleType) e.type = t('onboarding.error_vehicle_type_required', { defaultValue: 'Selecciona un tipo de vehículo' });
    if (!isBicycle && !make.trim()) e.make = t('onboarding.error_make_required', { defaultValue: 'La marca es obligatoria' });
    if (!isBicycle && !model.trim()) e.model = t('onboarding.error_model_required', { defaultValue: 'El modelo es obligatorio' });
    if (!isBicycle && !isValidVehicleYear(year)) e.year = t('onboarding.error_year_invalid', { defaultValue: 'Año inválido' });
    if (!color.trim()) e.color = t('onboarding.error_color_required', { defaultValue: 'El color es obligatorio' });
    if (!isBicycle && !isValidPlateNumber(plateNumber.trim().toUpperCase())) e.plate = t('onboarding.error_plate_invalid', { defaultValue: 'Placa inválida (formato: X12345 o X123456)' });
    const c = parseInt(capacity, 10);
    const config = VEHICLE_CONFIGS.find((cfg) => cfg.vehicleType === vehicleType);
    const maxCap = config?.maxCapacity ?? 16;
    if (!isBicycle && (!c || c < 1 || c > maxCap)) e.capacity = t('onboarding.error_capacity_invalid', { defaultValue: 'La capacidad debe estar entre 1 y {{max}}.', max: maxCap });

    const allPhotosSelected = photos.filter(isPhotoNeeded).every((p) => p.uri);
    if (!allPhotosSelected) {
      e.photos = isBicycle
        ? t('profile.bicycle_photo_required')
        : t('profile.all_photos_required', { defaultValue: 'Debes subir las 3 fotos de verificación' });
    }

    setErrors(e);
    return Object.keys(e).length === 0;
  };

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!driverId || !vehicleType) return;
    if (!validate()) return;

    // If the vehicle never loaded, retry once here rather than returning in
    // silence — otherwise the button looks dead. Mirrors cargo-settings.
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

    // A new type or plate goes back to review (00650): say so before saving.
    const saved = savedRef.current;
    const needsReview = driverStatus === 'approved' && saved !== null
      && vehicleChangeNeedsReview(saved, { type: vehicleType, plate: savedPlate });
    if (!needsReview) {
      await saveVehicle(vId, false);
      return;
    }
    const confirmedId = vId;
    Alert.alert(
      t('profile.vehicle_review_confirm_title'),
      t('profile.vehicle_review_confirm_body'),
      [
        { text: t('common.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        { text: t('profile.vehicle_review_confirm_ok'), onPress: () => { void saveVehicle(confirmedId, true); } },
      ],
    );
  };

  const saveVehicle = async (vId: string, needsReview: boolean) => {
    if (!driverId || !vehicleType) return;
    setSaving(true);
    try {
      // 1. Upload all verification photos
      for (let i = 0; i < photos.length; i++) {
        const photo = photos[i]!;
        if (!photo.uri || !isPhotoNeeded(photo)) continue;

        setPhotos((prev) => prev.map((p, idx) =>
          idx === i ? { ...p, uploading: true } : p,
        ));

        try {
          const fileName = `${photo.type}-${Date.now()}.jpg`;
          await driverService.uploadDocument(driverId, photo.type, photo.uri, fileName);
          setPhotos((prev) => prev.map((p, idx) =>
            idx === i ? { ...p, uploading: false, uploaded: true } : p,
          ));
        } catch {
          setPhotos((prev) => prev.map((p, idx) =>
            idx === i ? { ...p, uploading: false, error: tc('errors.generic') } : p,
          ));
          setSaving(false);
          Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), tc('errors.generic'));
          return;
        }
      }

      // 2. Update vehicle data
      await driverService.updateVehicle(vId, {
        type: vehicleType,
        make: make.trim(),
        model: model.trim(),
        year: isBicycle ? 0 : parseInt(year, 10),
        color: color.trim(),
        plate_number: savedPlate,
        capacity: isBicycle ? 0 : parseInt(capacity, 10),
      });

      if (needsReview) {
        // The server put the account back in review: refresh it so the app
        // moves to the review screen (the root layout routes by status).
        savedRef.current = { type: vehicleType, plate: savedPlate };
        Alert.alert('', t('profile.vehicle_review_sent'));
        if (userId) {
          // Best effort: the change is saved either way, and the next profile
          // load moves the app to the review screen too.
          try {
            const profile = await driverService.getProfile(userId);
            if (profile) setProfile(profile);
          } catch { /* keep the success message */ }
        }
        return;
      }
      Alert.alert(
        '',
        t('profile.vehicle_update_success', { defaultValue: 'Vehículo actualizado.' }),
        [{ text: 'OK', onPress: () => router.back() }],
      );
    } catch (err) {
      Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), err instanceof AppError ? err.message : tc('errors.generic'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen scroll bg={isDark ? 'dark' : 'white'} statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper }}>
      <View className="pt-4">
        {/* Header */}
        <ProfileScreenHeader
          title={t('profile.edit_vehicle_title', { defaultValue: 'Editar vehículo' })}
          onBack={() => router.back()}
        />

        {loading ? (
          <View className="items-center py-20">
            <Text variant="body" color="primary" className="opacity-50">...</Text>
          </View>
        ) : (
          <>
            {/* ── Vehicle Type Selector ── */}
            <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
              <View className="flex-row items-center mb-3">
                <Ionicons name="car-sport" size={20} color={midnightEmber.accent[500]} />
                <Text variant="body" color="primary" className="ml-2 font-semibold">
                  {t('onboarding.vehicle_type', { defaultValue: 'Tipo de vehículo' })}
                </Text>
              </View>
              <View className="flex-row flex-wrap gap-3">
                {vehicleChoices.map((config) => {
                  const isSelected = vehicleType === config.vehicleType;
                  return (
                    <Pressable
                      key={config.vehicleType}
                      onPress={() => handleTypeSelect(config)}
                      style={{
                        width: '30%',
                        borderWidth: 2,
                        borderColor: isSelected ? config.accent : midnightEmber.screen.line.default,
                        borderRadius: 12,
                        backgroundColor: isSelected ? `${config.accent}15` : midnightEmber.screen.bg.canvas,
                        padding: 12,
                        alignItems: 'center',
                      }}
                    >
                      <Image
                        source={config.image}
                        style={{ width: 48, height: 48, marginBottom: 4 }}
                        resizeMode="contain"
                      />
                      <Text
                        variant="caption"
                        style={{ color: isSelected ? config.accent : midnightEmber.screen.text.primary, fontWeight: '700' }}
                      >
                        {config.label}
                      </Text>
                      {isSelected && (
                        <View style={{ position: 'absolute', top: 4, right: 4 }}>
                          <Ionicons name="checkmark-circle" size={16} color={config.accent} />
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
              {isBicycle ? (
                <Text variant="caption" color="primary" className="opacity-60 mt-2">
                  {t('onboarding.bicycle_note', { max: BICYCLE_MAX_WEIGHT_KG })}
                </Text>
              ) : null}
              {errors.type ? (
                <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="mt-2">{errors.type}</Text>
              ) : null}
            </Card>

            {/* ── Vehicle Details ── */}
            <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
              <View className="flex-row items-center mb-3">
                <Ionicons name="information-circle" size={20} color="#3B82F6" />
                <Text variant="body" color="primary" className="ml-2 font-semibold">
                  {t('onboarding.vehicle_details_title', { defaultValue: 'Detalles del vehículo' })}
                </Text>
              </View>
              <Input
                label={t('onboarding.vehicle_make', { defaultValue: 'Marca' })}
                value={make}
                onChangeText={setMake}
                placeholder="Custom"
                variant="light"
              />
              {errors.make ? <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{errors.make}</Text> : null}

              <Input
                label={t('onboarding.vehicle_model', { defaultValue: 'Modelo' })}
                value={model}
                onChangeText={setModel}
                placeholder={t('profile.vehicle_model_placeholder', { defaultValue: 'Triciclo Eléctrico' })}
                variant="light"
              />
              {errors.model ? <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{errors.model}</Text> : null}

              <View className="flex-row gap-3">
                {!isBicycle && (
                <View className="flex-1">
                  <Input
                    label={t('onboarding.vehicle_year', { defaultValue: 'Año' })}
                    value={year}
                    onChangeText={setYear}
                    keyboardType="number-pad"
                    placeholder="2024"
                    variant="light"
                  />
                  {errors.year ? <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{errors.year}</Text> : null}
                </View>
                )}
                <View className="flex-1">
                  <Input
                    label={t('onboarding.vehicle_color', { defaultValue: 'Color' })}
                    value={color}
                    onChangeText={setColor}
                    placeholder={t('onboarding.vehicle_color_placeholder', { defaultValue: 'Azul' })}
                    variant="light"
                  />
                  {errors.color ? <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{errors.color}</Text> : null}
                </View>
              </View>

              {!isBicycle && (
              <>
              <Input
                label={t('onboarding.plate_number', { defaultValue: 'Número de placa' })}
                value={plateNumber}
                onChangeText={setPlateNumber}
                autoCapitalize="characters"
                placeholder="P123456"
                variant="light"
              />
              {errors.plate ? <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{errors.plate}</Text> : null}

              <Input
                label={t('onboarding.max_passengers', { defaultValue: 'Máx. pasajeros' })}
                value={capacity}
                onChangeText={setCapacity}
                keyboardType="number-pad"
                placeholder="4"
                editable={vehicleType !== 'moto'}
                variant="light"
              />
              {errors.capacity ? <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{errors.capacity}</Text> : null}
              </>
              )}
            </Card>

            {/* ── Verification Photos ── */}
            <Card theme="light" variant="filled" padding="md" className="mb-6 bg-white">
              <View className="flex-row items-center mb-2">
                <Ionicons name="camera-outline" size={20} color={midnightEmber.accent[500]} />
                <Text variant="body" color="primary" className="ml-2 font-semibold">
                  {t('profile.verification_photos', { defaultValue: 'Fotos de verificación' })}
                </Text>
              </View>
              <Text variant="caption" color="primary" className="opacity-40 mb-4">
                {t('profile.verification_photos_desc', { defaultValue: 'Sube las fotos requeridas para verificar el cambio' })}
              </Text>

              {photos.map((photo, index) => isPhotoNeeded(photo) && (
                <Pressable
                  key={photo.type}
                  onPress={() => choosePhotoSource(index)}
                  className="flex-row items-center p-3 rounded-xl mb-3"
                  style={{ backgroundColor: midnightEmber.screen.bg.sunken }}
                >
                  {photo.uri ? (
                    <Image
                      source={{ uri: photo.uri }}
                      style={{ width: 48, height: 48, borderRadius: 8, marginRight: 12 }}
                      resizeMode="cover"
                    />
                  ) : (
                    <View className="w-12 h-12 rounded-lg items-center justify-center mr-3" style={{ backgroundColor: midnightEmber.screen.line.default }}>
                      <Ionicons name={photo.icon} size={20} color={midnightEmber.screen.text.tertiary} />
                    </View>
                  )}
                  <View className="flex-1">
                    <Text variant="body" color="primary">
                      {t(photo.labelKey, { defaultValue: photo.defaultLabel })}
                    </Text>
                    <Text variant="caption" color="primary" className="opacity-50">
                      {photo.uploading
                        ? '...'
                        : photo.uploaded
                          ? t('profile.photo_uploaded', { defaultValue: 'Foto subida' })
                          : photo.uri
                            ? t('profile.change_photo_label', { defaultValue: 'Cambiar' })
                            : t('profile.photo_required', { defaultValue: 'Foto requerida' })}
                    </Text>
                    {photo.error ? (
                      <Text variant="caption" style={{ color: midnightEmber.state.danger }}>{photo.error}</Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={photo.uri ? 'checkmark-circle' : 'add-circle-outline'}
                    size={24}
                    color={photo.uri ? midnightEmber.state.success : midnightEmber.screen.text.tertiary}
                  />
                </Pressable>
              ))}

              {errors.photos ? (
                <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="mt-1">{errors.photos}</Text>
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
