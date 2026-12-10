// ============================================================
// Image-picker permission gate (client app)
//
// Request the OS permission for the chosen source BEFORE launching the picker.
// expo-image-picker's launchCameraAsync throws "Missing camera or camera roll
// permission" on iOS when camera permission wasn't requested/granted — which
// Apple App Review hit on the Edit Profile screen (rejection 2.1(a), build 16).
// The avatar pickers used to launch the picker with no prior request; the throw
// surfaced as the generic "Failed to upload photo" alert.
//
// Returns true when the caller may proceed to launch the picker. When denied it
// shows a clear, source-specific message (and an "Open Settings" shortcut once
// the OS won't prompt again) instead of the misleading upload error.
// ============================================================
import * as ImagePicker from 'expo-image-picker';
import { Alert, Linking } from 'react-native';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

export async function ensurePickerPermission(
  source: 'camera' | 'gallery',
  t: Translate,
): Promise<boolean> {
  const res =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

  // On iOS a "limited" photo selection still reports status 'granted'; the
  // system PHPicker then returns only the chosen asset, which is all we need.
  if (res.status === 'granted') return true;

  // The keys are in common.json and name it ("common:…"): `t` is the caller's,
  // and the fleet screens translate with the driver namespace (TG-92).
  const body =
    source === 'camera'
      ? t('common:permissions.camera_body', {
          defaultValue: 'Activa el acceso a la cámara en Ajustes para tomar tu foto.',
        })
      : t('common:permissions.gallery_body', {
          defaultValue: 'Activa el acceso a tus fotos en Ajustes para elegir una imagen.',
        });

  Alert.alert(
    t('common:permissions.title', { defaultValue: 'Permiso necesario' }),
    body,
    res.canAskAgain
      ? [{ text: t('common:ok', { defaultValue: 'Entendido' }) }]
      : [
          { text: t('common:cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
          {
            text: t('common:permissions.open_settings', { defaultValue: 'Abrir Ajustes' }),
            onPress: () => {
              void Linking.openSettings();
            },
          },
        ],
  );
  return false;
}
