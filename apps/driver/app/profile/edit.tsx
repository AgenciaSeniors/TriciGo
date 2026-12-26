import React, { useState, useEffect, useCallback } from 'react';
import { View, Alert, Pressable, ActionSheetIOS, Platform, Image } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Switch } from '@tricigo/ui/Switch';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { Avatar } from '@tricigo/ui/Avatar';
import { AvatarCropModal } from '@tricigo/ui/AvatarCropModal';
import { Card } from '@tricigo/ui/Card';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { authService, driverService, isSmsPausedError } from '@tricigo/api';
import {
  isValidEmail,
  isValidCubanPhone,
  normalizeCubanPhone,
  PACKAGE_CATEGORY_LABELS,
  realEmail,
  emailNoticeErrorKey,
  profileEmailSavePlan,
  isUnreadablePickedPhoto,
  formatPhoneForDisplay,
} from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { ensurePickerPermission } from '@/lib/ensurePickerPermission';
import { resizeImageForCrop } from '@/lib/compressDocument';
import { launchPickerWithRecovery, consumeRecoveredPickerAsset } from '@/lib/cameraRecovery';
import type { Vehicle } from '@tricigo/types';

const RECOVERY_FLOW = 'avatar-edit';

/** The vehicle names in the app's language (driver namespace: this screen also has a common t). */
const VEHICLE_TYPE_LABEL_KEYS: Record<string, { labelKey: string; label: string }> = {
  triciclo: { labelKey: 'driver:onboarding.triciclo', label: 'Triciclo' },
  moto: { labelKey: 'driver:onboarding.moto', label: 'Moto' },
  auto: { labelKey: 'driver:onboarding.auto', label: 'Auto' },
  confort: { labelKey: 'driver:onboarding.vehicle_confort', label: 'Confort' },
  bicicleta: { labelKey: 'driver:onboarding.bicicleta', label: 'Bicicleta' },
};

const VEHICLE_IMAGES: Record<string, any> = {
  triciclo: require('../../assets/vehicles/selection/triciclo.png'),
  moto: require('../../assets/vehicles/selection/moto.png'),
  // Auto card uses the side-view sedan (selection/); the top-down
  // almendrón marker stays on the live map only.
  auto: require('../../assets/vehicles/selection/auto.png'),
  confort: require('../../assets/vehicles/selection/confort.png'),
  bicicleta: require('../../assets/vehicles/selection/bicicleta.png'),
};

export default function EditProfileScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const { t: td, i18n } = useTranslation('driver');
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  // These errors sit on the page itself, which follows the theme (TG-100).
  const errorInk = isDark ? colors.error.light : colors.error.dark;
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const driverId = useDriverStore((s) => s.profile?.id);
  const driverProfile = useDriverStore((s) => s.profile);

  const lang = (i18n.language ?? 'es') as 'es' | 'en' | 'pt';

  // Form state
  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [email, setEmail] = useState(realEmail(user?.email) ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatar_url ?? null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  // Pending crop — when the user picks a photo, we open the AvatarCropModal
  // (parity D1 with client). Stays null until the modal confirms or cancels.
  const [pendingCrop, setPendingCrop] = useState<{ uri: string; width: number; height: number } | null>(null);

  // Recovery: if Android killed the app while the avatar camera/gallery was
  // open (common on low-RAM devices — the user sees the app "go back"), pick
  // up the captured photo on remount and reopen the crop modal with it.
  // consumeRecoveredPickerAsset is one-shot, so effect re-runs are no-ops.
  useEffect(() => {
    let cancelled = false;
    consumeRecoveredPickerAsset(RECOVERY_FLOW).then(async (rec) => {
      if (cancelled || !rec) return;
      const { asset } = rec;
      if (!asset.width || !asset.height) return;
      const safe = await resizeImageForCrop(asset.uri, asset.width, asset.height);
      if (!cancelled) setPendingCrop({ uri: safe.uri, width: safe.width, height: safe.height });
    });
    return () => { cancelled = true; };
  }, []);

  // Vehicle state (full object)
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const acceptsCargo = vehicle?.accepts_cargo ?? false;
  const vehicleId = vehicle?.id ?? null;

  // Validation errors
  const [emailError, setEmailError] = useState('');
  const [phoneError, setPhoneError] = useState('');

  // OTP state
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);

  // Load vehicle on mount
  useEffect(() => {
    if (!driverId) return;
    driverService.getVehicle(driverId).then((v) => {
      if (v) setVehicle(v);
    }).catch(() => {});
  }, [driverId]);

  // Refresh vehicle when returning from cargo-settings or edit-vehicle
  useFocusEffect(
    useCallback(() => {
      if (driverId) {
        driverService.getVehicle(driverId).then((v) => {
          if (v) setVehicle(v);
        }).catch(() => {});
      }
    }, [driverId]),
  );

  // ── Avatar ──────────────────────────────────────────────────────────────────
  // Picker abre el sistema photo picker (Android 13+ no respeta allowsEditing,
  // por eso lo quitamos y delegamos el crop al `<AvatarCropModal />` shared
  // que tiene la misma UX cross-platform que el cliente. Output spec
  // garantizado: 384×384 JPEG q=0.7).
  const pickAndUploadAvatar = async (source: 'camera' | 'gallery') => {
    if (!user) return;
    const useGallery = Platform.OS === 'web' || source === 'gallery';
    // Ask for camera/photos permission first; without it expo-image-picker
    // throws "Missing camera or camera roll permission" on iOS (Apple 2.1(a)).
    if (!(await ensurePickerPermission(useGallery ? 'gallery' : 'camera', t))) return;
    try {
      // Mark the launch so the relaunched app can recover the photo if the OS
      // kills our process while the camera/gallery is open (cameraRecovery.ts).
      // quality 0.8 (not 1): the crop modal outputs a 384px JPEG anyway.
      const pickerResult = await launchPickerWithRecovery(RECOVERY_FLOW, undefined, () =>
        useGallery
          ? ImagePicker.launchImageLibraryAsync({
              mediaTypes: ImagePicker.MediaTypeOptions.Images,
              quality: 0.8,
            })
          : ImagePicker.launchCameraAsync({
              mediaTypes: ImagePicker.MediaTypeOptions.Images,
              quality: 0.8,
            }),
      );

      if (pickerResult.canceled || !pickerResult.assets[0]) return;

      const asset = pickerResult.assets[0];
      if (!asset.width || !asset.height) {
        Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), t('errors.generic'));
        return;
      }
      // Downscale to ≤1600px BEFORE the crop modal so a huge photo doesn't
      // OOM-kill the app during the interactive crop on low-RAM Android.
      const safe = await resizeImageForCrop(asset.uri, asset.width, asset.height);
      // Open the shared crop modal — confirm dispara el upload real.
      setPendingCrop({ uri: safe.uri, width: safe.width, height: safe.height });
    } catch (err) {
      Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), isUnreadablePickedPhoto(err) ? t('errors.photo_unreadable') : t('errors.generic'));
    }
  };

  // Called when the user confirms the crop. Receives a 384×384 JPEG URI
  // ready to upload (no resize needed — el AvatarCropModal output ya está
  // dimensionado correctamente).
  const handleCropConfirm = async (croppedUri: string) => {
    if (!user) return;
    setPendingCrop(null);
    setUploadingAvatar(true);
    try {
      const publicUrl = await authService.uploadAvatar(user.id, croppedUri);
      setAvatarUrl(publicUrl);
      setUser({ ...user, avatar_url: publicUrl });
    } catch {
      Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), t('errors.generic'));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleAvatarPress = () => {
    if (Platform.OS === 'web') {
      pickAndUploadAvatar('gallery');
      return;
    }
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [t('cancel'), t('profile.take_photo', { defaultValue: 'Tomar foto' }), t('profile.choose_photo', { defaultValue: 'Elegir de galería' })],
          cancelButtonIndex: 0,
        },
        (buttonIndex) => {
          if (buttonIndex === 1) pickAndUploadAvatar('camera');
          else if (buttonIndex === 2) pickAndUploadAvatar('gallery');
        },
      );
    } else {
      Alert.alert(
        t('profile.change_photo', { defaultValue: 'Cambiar foto' }),
        '',
        [
          { text: t('cancel'), style: 'cancel' },
          { text: t('profile.take_photo', { defaultValue: 'Tomar foto' }), onPress: () => pickAndUploadAvatar('camera') },
          { text: t('profile.choose_photo', { defaultValue: 'Elegir de galería' }), onPress: () => pickAndUploadAvatar('gallery') },
        ],
      );
    }
  };

  // ── Cargo toggle ────────────────────────────────────────────────────────────
  const handleCargoToggle = (value: boolean) => {
    if (value) {
      router.push('/profile/cargo-settings');
    } else {
      Alert.alert(
        td('profile.cargo_disabled_confirm', { defaultValue: '¿Dejar de aceptar envíos?' }),
        td('profile.cargo_disabled_msg', { defaultValue: 'Ya no recibirás pedidos de envío de paquetes.' }),
        [
          { text: t('cancel'), style: 'cancel' },
          {
            text: t('confirm', { defaultValue: 'Confirmar' }),
            style: 'destructive',
            onPress: async () => {
              if (!vehicleId) return;
              try {
                await driverService.updateVehicleCargo(vehicleId, { accepts_cargo: false });
                setVehicle((prev) => prev ? { ...prev, accepts_cargo: false } : prev);
              } catch {
                Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), t('errors.generic'));
              }
            },
          },
        ],
      );
    }
  };

  // ── Save ────────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!user) return;

    setEmailError('');
    setPhoneError('');

    if (email.trim() && !isValidEmail(email.trim())) {
      setEmailError(td('profile.invalid_email', { defaultValue: 'El correo electrónico no es válido' }));
      return;
    }

    const phoneChanged = phone.trim() !== (user.phone ?? '');
    // The placeholder phone_<n>@tricigo.app counts as no address, so a first one on
    // a phone account is a change. See profileEmailSavePlan for why users.email is
    // written here only to clear it.
    const emailPlan = profileEmailSavePlan(email, user.email);

    if (phoneChanged) {
      const normalized = normalizeCubanPhone(phone.trim());
      if (!normalized) {
        setPhoneError(td('profile.invalid_phone', { defaultValue: 'El número de teléfono no es válido' }));
        return;
      }

      if (!otpStep) {
        setSendingOtp(true);
        try {
          await authService.sendOTP(normalized);
          setOtpStep(true);
        } catch (err) {
          Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), isSmsPausedError(err) ? t('auth.sms_paused') : t('errors.generic'));
        } finally {
          setSendingOtp(false);
        }
        return;
      }

      if (!otpCode || otpCode.length < 6) {
        Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), td('profile.invalid_otp', { defaultValue: 'El código de verificación es incorrecto' }));
        return;
      }
      try {
        const normalized2 = normalizeCubanPhone(phone.trim())!;
        await authService.verifyPhoneLink(normalized2, otpCode);
      } catch {
        Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), td('profile.invalid_otp', { defaultValue: 'El código de verificación es incorrecto' }));
        return;
      }
    }

    setSaving(true);
    try {
      const updated = await authService.updateProfile(user.id, {
        full_name: fullName.trim(),
        ...(emailPlan.clear ? { email: null } : {}),
      });
      setUser(updated);

      // El correo escrito acá solo llegaba a public.users — cosmético. La cuenta
      // sigue teniendo el sintético phone_<n>@tricigo.app en auth.users, así que
      // ese correo NO servía para entrar. Medido 2026-08-16: 63 de 90 conductores
      // tenían uno guardado así y durante el apagón de SMS del 15-ago (15 h sin
      // códigos) ninguno pudo usarlo. Ahora, cuando cambia, lo promovemos a
      // identidad real y el conductor lo confirma por correo.
      //
      // Va DESPUÉS del guardado y con su propio catch a propósito: si esto falla,
      // el nombre ya quedó guardado y no se pierde el trabajo del conductor. El
      // correo nuevo solo lo escribe add-email-with-verification, así que si falla
      // no queda guardado: la pantalla sigue abierta para reintentar.
      if (emailPlan.send) {
        try {
          await authService.addBackupEmail(emailPlan.send);
          setUser({ ...updated, email: emailPlan.send.toLowerCase() });
          Alert.alert(
            td('profile.backup_email_sent_title', { defaultValue: 'Confirma tu correo' }),
            td('profile.backup_email_sent_body', {
              email: emailPlan.send,
              defaultValue:
                'Te enviamos un enlace a {{email}}. Confírmalo y vas a poder entrar con tu correo cuando no te lleguen los códigos por SMS.',
            }),
          );
        } catch (err) {
          const code = (err as { code?: string } | null)?.code;
          Alert.alert(
            td('profile.backup_email_failed_title', { defaultValue: 'Correo no confirmado' }),
            code === 'email_already_taken'
              ? td('profile.backup_email_taken', {
                  defaultValue: 'Ese correo ya pertenece a otra cuenta de TriciGo. Prueba con otro.',
                })
              : t(emailNoticeErrorKey(code)),
          );
          return;
        }
      }

      router.back();
    } catch {
      Alert.alert(t('errors.generic_title', { defaultValue: 'Error' }), t('errors.generic'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen scroll bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }}>
      <View className="pt-4">
        <ProfileScreenHeader
          title={t('profile.edit_profile')}
          onBack={() => router.back()}
          backAccessibilityLabel={t('back')}
        />

        {/* Avatar */}
        <View className="items-center mb-6">
          <Avatar
            uri={avatarUrl}
            size={96}
            name={fullName || user?.full_name}
            onPress={handleAvatarPress}
            showEditBadge
            loading={uploadingAvatar}
          />
          <Pressable onPress={handleAvatarPress} className="mt-2">
            <Text variant="bodySmall" color="accent">{t('profile.change_photo', { defaultValue: 'Cambiar foto' })}</Text>
          </Pressable>
        </View>

        {/* Name */}
        <Input label={t('profile.name')} value={fullName} onChangeText={setFullName} variant="light" />

        {/* Email with validation */}
        <Input
          label={t('profile.email')}
          value={email}
          onChangeText={(v) => { setEmail(v); setEmailError(''); }}
          keyboardType="email-address"
          autoCapitalize="none"
          variant="light"
        />
        {emailError ? (
          <Text variant="caption" style={{ color: errorInk }} className="-mt-2 mb-2 ml-1">{emailError}</Text>
        ) : null}

        {/* Phone with validation */}
        <Input
          label={t('profile.phone')}
          value={phone}
          onChangeText={(v) => { setPhone(v); setPhoneError(''); setOtpStep(false); setOtpCode(''); }}
          keyboardType="phone-pad"
          variant="light"
        />
        {phoneError ? (
          <Text variant="caption" style={{ color: errorInk }} className="-mt-2 mb-2 ml-1">{phoneError}</Text>
        ) : null}

        {/* OTP input */}
        {otpStep && (
          <View className="mb-4 p-4 rounded-xl border" style={{ backgroundColor: midnightEmber.screen.bg.sunken, borderColor: `${midnightEmber.accent[500]}4D` }}>
            <Text variant="bodySmall" color="primary" className="mb-2">
              {td('profile.otp_sent', { phone: formatPhoneForDisplay(phone), defaultValue: 'Código enviado a {{phone}}' })}
            </Text>
            <Input
              label={td('profile.enter_otp', { defaultValue: 'Código de verificación' })}
              value={otpCode}
              onChangeText={setOtpCode}
              keyboardType="number-pad"
              maxLength={6}
              placeholder="000000"
              variant="light"
            />
          </View>
        )}

        {/* ── Driver Stats ──────────────────────────────────────────────────── */}
        {driverProfile && (
          <Card theme="light" variant="filled" padding="md" className="mb-4 border"
            style={{ backgroundColor: midnightEmber.screen.bg.surface, borderColor: midnightEmber.screen.line.default }}>
            <View className="flex-row justify-between">
              <View className="items-center flex-1">
                <Text variant="h4" color="accent">
                  {driverProfile.rating_avg != null && !isNaN(driverProfile.rating_avg)
                    ? driverProfile.rating_avg.toFixed(1)
                    : '--'}
                </Text>
                <Text variant="caption" color="primary" className="opacity-50">
                  {td('earnings.rating', { defaultValue: 'Tu calificación' })}
                </Text>
              </View>
              <View className="items-center flex-1">
                <Text variant="h4" color="accent">{driverProfile.status ? td(`common.status_${driverProfile.status}`, { defaultValue: driverProfile.status }) : '--'}</Text>
                <Text variant="caption" color="primary" className="opacity-50">
                  {td('common.status_label', { defaultValue: 'Estado' })}
                </Text>
              </View>
              <View className="items-center flex-1">
                <Text variant="h4" color="accent">{driverProfile.total_rides_completed ?? driverProfile.total_rides ?? 0}</Text>
                <Text variant="caption" color="primary" className="opacity-50">
                  {td('trips_history.title', { defaultValue: 'Mis viajes' })}
                </Text>
              </View>
            </View>
          </Card>
        )}

        {/* ── Vehicle Card ──────────────────────────────────────────────────── */}
        {vehicle && (
          <Card theme="light" variant="filled" padding="md" className="mb-4 border"
            style={{ backgroundColor: midnightEmber.screen.bg.surface, borderColor: midnightEmber.screen.line.default }}>
            {/* Header with edit link */}
            <View className="flex-row items-center justify-between mb-3">
              <Text variant="label" color="primary" className="opacity-70">
                {t('profile.vehicle_info')}
              </Text>
              <Pressable onPress={() => router.push('/profile/edit-vehicle')}>
                <Text variant="bodySmall" color="accent">
                  {td('profile.edit_vehicle', { defaultValue: 'Editar vehículo' })}
                </Text>
              </Pressable>
            </View>

            {/* Vehicle image + type + make/model */}
            <View className="flex-row items-center mb-3">
              {vehicle.type && VEHICLE_IMAGES[vehicle.type] && (
                <Image
                  source={VEHICLE_IMAGES[vehicle.type]}
                  style={{ width: 64, height: 64, marginRight: 12 }}
                  resizeMode="contain"
                />
              )}
              <View className="flex-1">
                <Text variant="body" color="primary" className="font-bold">
                  {VEHICLE_TYPE_LABEL_KEYS[vehicle.type]
                    ? td(VEHICLE_TYPE_LABEL_KEYS[vehicle.type]!.labelKey, { defaultValue: VEHICLE_TYPE_LABEL_KEYS[vehicle.type]!.label })
                    : vehicle.type}
                </Text>
                <Text variant="bodySmall" color="primary" className="opacity-50">
                  {[vehicle.make, vehicle.model, vehicle.year > 0 && `(${vehicle.year})`].filter(Boolean).join(' ')}
                </Text>
              </View>
            </View>

            {/* Badges: color, placa, capacidad */}
            <View className="flex-row flex-wrap gap-2 mb-2">
              <View className="px-3 py-1.5 rounded-full" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                <Text variant="caption" color="primary">{vehicle.color}</Text>
              </View>
              {vehicle.type !== 'bicicleta' && (
              <>
              <View className="px-3 py-1.5 rounded-full" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                <Text variant="caption" color="primary">{vehicle.plate_number}</Text>
              </View>
              <View className="px-3 py-1.5 rounded-full flex-row items-center gap-1" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                <Ionicons name="people" size={12} color={midnightEmber.screen.text.tertiary} />
                <Text variant="caption" color="primary">{td('onboarding.vehicle_capacity', { count: Number(vehicle.capacity) || 0, defaultValue: '{{count}} pasajeros' })}</Text>
              </View>
              </>
              )}
            </View>

            {/* Cargo details */}
            {vehicle.accepts_cargo && (
              <>
                <View className="flex-row items-center rounded-lg px-3 py-2 mt-1" style={{ backgroundColor: `${midnightEmber.accent[500]}1A` }}>
                  <Ionicons name="cube" size={14} color={midnightEmber.accent[300]} />
                  <Text variant="caption" className="ml-2" style={{ color: midnightEmber.accent[300] }}>
                    {td('onboarding.accepts_deliveries_max', {
                      defaultValue: 'Acepta envíos — Máx. {{kg}} kg',
                      kg: vehicle.max_cargo_weight_kg,
                    })}
                  </Text>
                </View>
                {(vehicle.max_cargo_length_cm || vehicle.max_cargo_width_cm || vehicle.max_cargo_height_cm) ? (
                  <Text variant="caption" color="primary" className="opacity-40 mt-1 ml-1">
                    {td('delivery.measures_cm', {
                      defaultValue: '{{length}} × {{width}} × {{height}} cm',
                      length: vehicle.max_cargo_length_cm ?? '-',
                      width: vehicle.max_cargo_width_cm ?? '-',
                      height: vehicle.max_cargo_height_cm ?? '-',
                    })}
                  </Text>
                ) : null}
                {vehicle.accepted_cargo_categories?.length > 0 && (
                  <View className="flex-row flex-wrap gap-1 mt-2">
                    {vehicle.accepted_cargo_categories.map((cat) => (
                      <View key={cat} className="px-2 py-1 rounded-full" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                        <Text variant="caption" color="primary" className="opacity-60">
                          {PACKAGE_CATEGORY_LABELS[cat]?.[lang] ?? cat}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}
          </Card>
        )}

        {/* ── Accepts deliveries toggle ─────────────────────────────────────── */}
        {/* A bicycle only does deliveries: there is nothing to turn off. */}
        {vehicle?.type !== 'bicicleta' && (
        <View className="flex-row items-center justify-between py-4 px-1 mb-4 border-t" style={{ borderTopColor: midnightEmber.screen.line.default }}>
          <View className="flex-1 mr-4">
            <Text variant="body" color="primary">
              {td('onboarding.accepts_deliveries', { defaultValue: 'Acepta envíos' })}
            </Text>
            <Text variant="caption" color="primary" className="opacity-50 mt-1">
              {td('profile.accepts_deliveries_desc', { defaultValue: 'Recibe pedidos de envío de paquetes' })}
            </Text>
          </View>
          <Switch
            value={acceptsCargo}
            onValueChange={handleCargoToggle}
            accessibilityLabel={td('onboarding.accepts_deliveries', { defaultValue: 'Acepta envíos' })}
          />
        </View>
        )}

        {/* Save button */}
        <Button
          title={otpStep ? td('profile.verify_phone', { defaultValue: 'Verificar teléfono' }) : t('save')}
          onPress={handleSave}
          loading={saving || sendingOtp}
          fullWidth
          size="lg"
        />
      </View>

      {/* Shared avatar crop modal — same UX as client (parity D1).
          Drag/zoom + circular guide + 384×384 JPEG q=0.7 output. */}
      <AvatarCropModal
        visible={pendingCrop !== null}
        imageUri={pendingCrop?.uri ?? null}
        imageWidth={pendingCrop?.width ?? 0}
        imageHeight={pendingCrop?.height ?? 0}
        onCancel={() => setPendingCrop(null)}
        onConfirm={handleCropConfirm}
      />
      </View>
    </Screen>
  );
}
