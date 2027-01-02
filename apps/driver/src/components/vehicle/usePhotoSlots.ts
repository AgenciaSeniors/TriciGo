import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import { useTranslation } from '@tricigo/i18n';
import { isUnreadablePickedPhoto } from '@tricigo/utils';
import { compressDocument, formatSizeDelta } from '@/lib/compressDocument';
import { newUuid } from '@/lib/device';
import { ensurePickerPermission } from '@/lib/ensurePickerPermission';
import {
  launchPickerWithRecovery,
  consumeRecoveredPickerAsset,
  restoreRecoveredPickerAsset,
  type RecoveredPickerAsset,
} from '@/lib/cameraRecovery';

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
 *
 * `target` is what the photos belong to, when one screen serves several (the vehicle "Editar
 * vehículo" opened, 00745): a recovered photo is put back only on the screen of its own vehicle.
 * `null` means not known yet: nothing is recovered, and a photo picked meanwhile is not marked for
 * recovery. Leave it out where the flow has one instance ("Agregar vehículo").
 */
export function usePhotoSlots<T extends PhotoSlot>(flow: string, initial: T[], target?: string | null) {
  const { t } = useTranslation('driver');
  const { t: tc } = useTranslation('common');
  const [photos, setPhotosState] = useState<T[]>(initial);
  // The photos as they are now, also in the middle of a save, when the state shows them only on the
  // next render. Every write goes through setPhotos, which keeps it.
  const current = useRef<T[]>(initial);
  const setPhotos = useCallback((next: T[] | ((prev: T[]) => T[])) => {
    current.current = typeof next === 'function' ? next(current.current) : next;
    setPhotosState(current.current);
  }, []);

  // Photos being chosen: from the permission prompt and the picker until the compressed photo is in
  // its slot. A save waits for them (uploadMissing), so a photo chosen before it ends, even one whose
  // compression ends after the other uploads, is uploaded in it.
  const picking = useRef(new Set<Promise<unknown>>());
  const track = useCallback(<R,>(work: Promise<R>): Promise<R> => {
    picking.current.add(work);
    const done = () => { picking.current.delete(work); };
    work.then(done, done);
    return work;
  }, []);

  // Shared tail of pickPhoto (compress + fill the slot), also the re-entry point
  // of the recovery path after Android killed the app mid-capture.
  const applyPickedPhoto = useCallback((index: number, asset: ImagePicker.ImagePickerAsset) => track((async () => {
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
      i === index ? { ...p, uri: compressed.uri, documentId: newUuid(), uploading: false, uploaded: false, error: null } : p,
    ));
  })()), [setPhotos, t, track]);

  const pickPhoto = useCallback((index: number, source: 'camera' | 'gallery' = 'gallery') => track((async () => {
    // Ask for the right permission first (Apple 2.1(a): avoid the iOS
    // "Missing camera or camera roll permission" throw).
    const useCamera = source === 'camera' && Platform.OS !== 'web';
    if (!(await ensurePickerPermission(useCamera ? 'camera' : 'gallery', tc))) return;
    try {
      // Marked around the launch, so the relaunched app can recover the photo if the OS kills our
      // process while the camera or the gallery is open (cameraRecovery, TG-53).
      const launch = () =>
        useCamera
          ? ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: false })
          : ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.7,
              // Vehicle photos are rectangular: skip the forced OS square crop.
              allowsEditing: false,
            });
      const result = target === null
        ? await launch()
        : await launchPickerWithRecovery(flow, { index: String(index), ...(target ? { target } : {}) }, launch);

      if (result.canceled || !result.assets?.[0]) return;
      await applyPickedPhoto(index, result.assets[0]);
    } catch (err) {
      // A photo kept in iCloud that the phone could not download says what to do (TG-53).
      Alert.alert(tc('errors.generic_title', { defaultValue: 'Error' }), isUnreadablePickedPhoto(err) ? tc('errors.photo_unreadable') : tc('errors.generic'));
    }
  })()), [applyPickedPhoto, flow, target, tc, track]);

  // Recovery: if Android killed the app while the picker was open for one of
  // the slots, put the photo back in its slot. consumeRecoveredPickerAsset is
  // one-shot, so a re-run of this effect does nothing.
  // The read counts as a photo being chosen, so a save started meanwhile waits for it.
  // A screen that goes away before the photo is in its slot (while the read is pending, or while
  // the photo is compressed) does not keep it: the match says no while the read is pending, and a
  // photo already taken is given back, so the next screen of its vehicle gets it.
  useEffect(() => {
    if (target === null) return;
    let cancelled = false;
    let holding: RecoveredPickerAsset | null = null;
    const matches = (meta: Record<string, string>) => !cancelled && (target === undefined || meta.target === target);
    void track(consumeRecoveredPickerAsset(flow, matches).then(async (rec) => {
      if (!rec) return;
      if (cancelled) {
        restoreRecoveredPickerAsset(flow, rec);
        return;
      }
      const index = Number.parseInt(rec.meta.index ?? '', 10);
      if (!Number.isInteger(index) || index < 0 || index >= current.current.length) return;
      holding = rec;
      try {
        await applyPickedPhoto(index, rec.asset);
      } finally {
        // In its slot (or the compression failed, as for any photo): this screen is done with it.
        // Gone meanwhile: the cleanup already gave it back.
        holding = null;
      }
    }));
    return () => {
      cancelled = true;
      if (holding) restoreRecoveredPickerAsset(flow, holding);
      holding = null;
    };
  }, [applyPickedPhoto, flow, target, track]);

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

  /**
   * Uploads every photo that is not uploaded yet, one at a time, reading the photos as they are now:
   * one picked while another was uploading (or whose compression finished after "Guardar") is
   * uploaded in the same save. A finished upload marks its slot only if the slot still holds that
   * photo (its documentId); a slot changed meanwhile stays to upload. Stops at the first failure.
   * `include` leaves out the slots the form does not show for the vehicle chosen now (TG-4: a moto's
   * license and circulación picked before switching to a bicycle are not uploaded).
   */
  const uploadMissing = useCallback(async (upload: (slot: T, index: number) => Promise<unknown>,
    include: (slot: T) => boolean = () => true):
    Promise<{ slot: T; index: number; error: unknown } | null> => {
    const done = new Set<string>();
    for (;;) {
      const index = current.current.findIndex(
        (p) => !!p.uri && !!p.documentId && !p.uploaded && !done.has(p.documentId) && include(p),
      );
      if (index < 0) {
        // Nothing left to upload; a photo still being chosen goes in this save too.
        if (picking.current.size === 0) return null;
        await Promise.allSettled([...picking.current]);
        continue;
      }
      const slot = current.current[index]!;
      const id = slot.documentId!;
      const mark = (patch: Partial<PhotoSlot>) =>
        setPhotos((prev) => prev.map((p, i) => (i === index && p.documentId === id ? { ...p, ...patch } : p)));
      mark({ uploading: true, error: null });
      try {
        await upload(slot, index);
      } catch (error) {
        mark({ uploading: false });
        return { slot, index, error };
      }
      done.add(id);
      mark({ uploading: false, uploaded: true });
    }
  }, [setPhotos]);

  return { photos, setPhotos, choosePhotoSource, uploadMissing };
}
