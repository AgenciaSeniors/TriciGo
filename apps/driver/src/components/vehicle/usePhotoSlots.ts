import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import { useTranslation } from '@tricigo/i18n';
import { isUnreadablePickedPhoto } from '@tricigo/utils';
import { compressDocument, formatSizeDelta } from '@/lib/compressDocument';
import { newUuid } from '@/lib/device';
import { ensurePickerPermission } from '@/lib/ensurePickerPermission';
import { launchPickerWithRecovery, consumeRecoveredPickerAsset } from '@/lib/cameraRecovery';

/** A photo the driver attaches before saving: picked (uri), then uploaded. */
export interface PhotoSlot {
  uri: string | null;
  /** The id its document will have: one per photo, the same in every retry, so it is saved once. */
  documentId: string | null;
  uploading: boolean;
  uploaded: boolean;
  error: string | null;
}

/**
 * The photos of a vehicle form ("Editar vehículo", "Agregar vehículo"): pick
 * from the camera or the gallery, compress, and recover the photo when Android
 * killed the app while the picker was open (cameraRecovery, keyed by `flow`).
 */
export function usePhotoSlots<T extends PhotoSlot>(flow: string, initial: T[]) {
  const { t } = useTranslation('driver');
  const { t: tc } = useTranslation('common');
  const [photos, setPhotos] = useState<T[]>(initial);
  const slotCount = useRef(initial.length);
  slotCount.current = photos.length;

  // Shared tail of pickPhoto (compress + fill the slot), also the re-entry point
  // of the recovery path after Android killed the app mid-capture.
  const applyPickedPhoto = useCallback(async (index: number, asset: ImagePicker.ImagePickerAsset) => {
    // Compress now, while the driver still looks at the picker, so the save
    // uploads a small file (3 × 4 MB photos take forever on Cuba's 3G).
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
      i === index ? { ...p, uri: compressed.uri, documentId: newUuid(), uploaded: false, error: null } : p,
    ));
  }, [t]);

  const pickPhoto = useCallback(async (index: number, source: 'camera' | 'gallery' = 'gallery') => {
    // Ask for the right permission first (Apple 2.1(a): avoid the iOS
    // "Missing camera or camera roll permission" throw).
    const useCamera = source === 'camera' && Platform.OS !== 'web';
    if (!(await ensurePickerPermission(useCamera ? 'camera' : 'gallery', tc))) return;
    try {
      // Marked around the launch, so the relaunched app can recover the photo if the OS kills our
      // process while the camera or the gallery is open (cameraRecovery, TG-53).
      const result = await launchPickerWithRecovery(flow, { index: String(index) }, () =>
        useCamera
          ? ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: false })
          : ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.7,
              // Vehicle photos are rectangular: skip the forced OS square crop.
              allowsEditing: false,
            }),
      );

      if (result.canceled || !result.assets?.[0]) return;
      await applyPickedPhoto(index, result.assets[0]);
    } catch (err) {
      // A photo kept in iCloud that the phone could not download says what to do (TG-53).
      Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), isUnreadablePickedPhoto(err) ? tc('errors.photo_unreadable') : tc('errors.generic'));
    }
  }, [applyPickedPhoto, flow, tc]);

  // Recovery: if Android killed the app while the picker was open for one of
  // the slots, put the photo back in its slot. consumeRecoveredPickerAsset is
  // one-shot, so a re-run of this effect does nothing.
  useEffect(() => {
    let cancelled = false;
    consumeRecoveredPickerAsset(flow).then((rec) => {
      if (cancelled || !rec) return;
      const index = Number.parseInt(rec.meta.index ?? '', 10);
      if (!Number.isInteger(index) || index < 0 || index >= slotCount.current) return;
      void applyPickedPhoto(index, rec.asset);
    });
    return () => { cancelled = true; };
  }, [applyPickedPhoto, flow]);

  // The camera instead of the gallery: on many Android phones the gallery is
  // Google Photos, which fails to load on Cuba's connection.
  const choosePhotoSource = useCallback((index: number, title: string) => {
    Alert.alert(
      title,
      t('onboarding.choose_photo_source', { defaultValue: '¿Cómo quieres agregar la foto?' }),
      [
        { text: t('onboarding.take_photo', { defaultValue: 'Tomar foto' }), onPress: () => { void pickPhoto(index, 'camera'); } },
        { text: t('onboarding.pick_from_gallery', { defaultValue: 'Seleccionar de galería' }), onPress: () => { void pickPhoto(index, 'gallery'); } },
        { text: tc('cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
      ],
    );
  }, [pickPhoto, t, tc]);

  return { photos, setPhotos, choosePhotoSource };
}
