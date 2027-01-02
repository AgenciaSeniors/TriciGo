import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, Pressable, ActivityIndicator, Alert, Platform } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import Toast from 'react-native-toast-message';
import { compressDocument, formatSizeDelta } from '@/lib/compressDocument';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import { vehicleShortLabel } from '@/lib/vehicleLabel';
import { isVehicleDocument, cubaTimeZone, isUnreadablePickedPhoto, readErrorKey } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useAssistantEntry } from '@/hooks/useAssistant';
import { AssistantCard } from '@/components/assistant/AssistantEntry';
import { documentUploadErrorMessage } from '@/lib/documentUploadError';
import { ensurePickerPermission } from '@/lib/ensurePickerPermission';
import { launchPickerWithRecovery, consumeRecoveredPickerAsset } from '@/lib/cameraRecovery';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { DriverDocument, SelfieCheck, DocumentType, Vehicle } from '@tricigo/types';

const RECOVERY_FLOW = 'profile-doc-reupload';

const DOC_TYPE_KEY: Record<string, string> = {
  national_id: 'onboarding.national_id',
  drivers_license: 'onboarding.drivers_license',
  vehicle_registration: 'onboarding.vehicle_registration',
  selfie: 'onboarding.selfie',
  vehicle_photo: 'onboarding.vehicle_photo',
  operating_license: 'onboarding.operating_license',
};

/** Document types that accept PDF uploads in addition to images */
const PDF_ELIGIBLE_TYPES: DocumentType[] = ['national_id', 'drivers_license', 'vehicle_registration', 'operating_license'];

type Target = { docType: DocumentType; vehicleId?: string };

export default function DocumentsScreen() {
  const driverId = useDriverStore((s) => s.profile?.id);
  return <DriverDocuments key={driverId} driverId={driverId} />;
}

function DriverDocuments({ driverId }: { driverId?: string }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const { t: tc } = useTranslation('common');
  const assistant = useAssistantEntry();
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  /** The driver's vehicles, or null while they were never read: that is not «has none». */
  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  /** Vehicles that documents name and the last good read did not have: deleted ones. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(false);
  const mounted = useRef(true);
  const reads = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = useCallback(() => mounted.current && useDriverStore.getState().profile?.id === driverId, [driverId]);
  const [documents, setDocuments] = useState<DriverDocument[]>([]);
  const [selfieChecks, setSelfieChecks] = useState<SelfieCheck[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reuploading, setReuploading] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    const read = ++reads.current;
    if (!driverId) {
      setLoading(false);
      return;
    }
    try {
      const [docs, checks, fleet] = await Promise.all([
        driverService.getDocumentVerificationStatus(driverId),
        driverService.getSelfieChecks(driverId, 5).catch(() => [] as SelfieCheck[]),
        driverService.getVehicles(driverId).catch(() => null),
      ]);
      if (!current() || read !== reads.current) return;
      setError(null);
      // A failed read keeps the last list, and what it told about deleted vehicles.
      if (fleet) {
        const own = fleet.filter(v => v.driver_id === driverId && !v.removed_at);
        setVehicles(own);
        setGone(new Set(docs.flatMap(doc => doc.vehicle_id && !own.some(v => v.id === doc.vehicle_id) ? [doc.vehicle_id] : [])));
      }
      setDocuments(docs);
      setSelfieChecks(checks);
    } catch (err) {
      if (current() && read === reads.current) setError(readErrorKey(err, 'driver/documents'));
    } finally {
      if (current() && read === reads.current) setLoading(false);
    }
  }, [current, driverId]);

  // Stale-on-mount: refetch verification status on focus / app foreground (an
  // admin approval/rejection should reflect without a full restart).
  useRefreshOnFocus(fetchData);

  // One path for gallery, camera, PDF and recovery. Never infer a target from
  // the active vehicle. The fleet can change while the picker is open.
  const replace = useCallback(async (
    { docType, vehicleId }: Target,
    source: 'pdf' | 'gallery' | 'camera' | { uri: string; mimeType?: string | null },
  ) => {
    if (!driverId || !current() || busy.current) return;
    busy.current = true;
    setReuploading(docType + ':' + (vehicleId ?? ''));
    try {
      let asset: { uri: string; name?: string; mimeType?: string | null };
      if (typeof source !== 'string') {
        asset = source;
      } else if (source === 'pdf') {
        const result = await DocumentPicker.getDocumentAsync({
          type: ['application/pdf', 'image/*'],
          copyToCacheDirectory: true,
        });
        if (result.canceled || !result.assets?.[0]) return;
        asset = result.assets[0];
      } else {
        const isSelfie = docType === 'selfie';
        const useCamera = Platform.OS !== 'web' && source === 'camera';
        if (!(await ensurePickerPermission(useCamera ? 'camera' : 'gallery', tc)) || !current()) return;
        const meta = { docType, driverId, ...(vehicleId && { vehicleId }) };
        const result = await launchPickerWithRecovery(RECOVERY_FLOW, meta, () =>
            useCamera
              ? ImagePicker.launchCameraAsync(
                  isSelfie
                    ? { mediaTypes: 'images', quality: 0.7, cameraType: ImagePicker.CameraType.front }
                    // Vehicle photo is rectangular — back camera, no forced square crop.
                    : { mediaTypes: 'images', quality: 0.7 },
                )
              : ImagePicker.launchImageLibraryAsync({
                  mediaTypes: 'images',
                  quality: 0.7,
                }),
        );
        if (result.canceled || !result.assets?.[0]) return;
        asset = result.assets[0];
      }
      if (!current()) return;
      const mimeType = asset.mimeType ?? (source === 'pdf' ? 'application/pdf' : 'image/jpeg');
      const extension = mimeType === 'application/pdf' ? 'pdf' : 'jpg';
      const fileName = asset.name ?? `${docType}-${Date.now()}.${extension}`;
      const compressed = await compressDocument(asset.uri, mimeType);
      if (!current()) return;
      if (isVehicleDocument(docType)) {
        const fleet = await driverService.getVehicles(driverId);
        if (!current()) return;
        if (!vehicleId || !fleet.some(v => v.id === vehicleId && v.driver_id === driverId && !v.removed_at)) {
          Alert.alert(t('verification.vehicle_unavailable_title'), t('verification.vehicle_unavailable'));
          await fetchData();
          return;
        }
      }
      if (compressed.wasCompressed && compressed.originalBytes > 0) {
        Toast.show({
          type: 'info',
          text1: t('onboarding.document_compressed', { defaultValue: 'Imagen optimizada' }),
          text2: formatSizeDelta(compressed.originalBytes, compressed.compressedBytes),
          visibilityTime: 2000,
        });
      }
      const uploadMime = compressed.wasCompressed ? 'image/jpeg' : mimeType;
      await driverService.uploadDocument(driverId, docType, compressed.uri, fileName, uploadMime, vehicleId);
      if (current()) await fetchData();
    } catch (err) {
      if (current()) Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        isUnreadablePickedPhoto(err) ? tc('errors.photo_unreadable') : documentUploadErrorMessage(err, tc),
      );
    } finally {
      busy.current = false;
      if (mounted.current) setReuploading(null);
    }
  }, [current, driverId, fetchData, t, tc]);

  useEffect(() => {
    if (!driverId) return;
    let cancelled = false;
    void consumeRecoveredPickerAsset(RECOVERY_FLOW).then(rec => {
      if (cancelled || !rec || !current()) return;
      const docType = rec.meta.docType as DocumentType | undefined;
      if (!docType || !Object.hasOwn(DOC_TYPE_KEY, docType)) return;
      if (rec.meta.driverId && rec.meta.driverId !== driverId) return;
      const vehicleId = isVehicleDocument(docType) ? rec.meta.vehicleId : undefined;
      if (isVehicleDocument(docType) && (!vehicleId || rec.meta.driverId !== driverId)) {
        Alert.alert(t('verification.vehicle_unavailable_title'), t('verification.vehicle_unavailable'));
        return;
      }
      void replace({ docType, vehicleId }, rec.asset);
    });
    return () => { cancelled = true; };
  }, [current, driverId, replace, t]);

  const handleReupload = useCallback((target: Target) => {
    const { docType } = target;
    if (busy.current) return;
    if (PDF_ELIGIBLE_TYPES.includes(docType)) {
      Alert.alert(
        t('onboarding.upload_method', { defaultValue: 'Método de subida' }),
        t('onboarding.choose_upload', { defaultValue: '¿Cómo quieres subir este documento?' }),
        [
          { text: t('onboarding.from_gallery', { defaultValue: 'Foto / Galería' }), onPress: () => replace(target, 'gallery') },
          { text: t('onboarding.upload_pdf', { defaultValue: 'Documento (PDF)' }), onPress: () => replace(target, 'pdf') },
          { text: t('common.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        ],
      );
    } else if (docType === 'vehicle_photo' || docType === 'selfie') {
      // Camera first (the natural action for both), gallery as the escape hatch
      // — vehicle_photo to bypass Google Photos, selfie so a denied camera
      // permission can't lock the driver out of replacing it. Keep both choices available.
      Alert.alert(
        // Falls back to the raw type if the label key is missing — same guard
        // as the document list below (DOC_TYPE_KEY is keyed by DB strings).
        DOC_TYPE_KEY[docType] ? t(DOC_TYPE_KEY[docType]!) : docType,
        t('onboarding.choose_photo_source', { defaultValue: '¿Cómo quieres agregar la foto?' }),
        [
          { text: t('onboarding.take_photo', { defaultValue: 'Tomar foto' }), onPress: () => replace(target, 'camera') },
          { text: t('onboarding.pick_from_gallery', { defaultValue: 'Seleccionar de galería' }), onPress: () => replace(target, 'gallery') },
          { text: t('common.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        ],
      );
    } else {
      replace(target, 'gallery');
    }
  }, [replace, t]);

  // A deleted vehicle keeps its documents on the server (00745). Its old
  // rejection is not something the driver can fix, so it is not listed. One that
  // is only missing from an old list can be new: its document stays (TG-481).
  const listed = documents.filter(doc => !isVehicleDocument(doc.document_type) || !doc.vehicle_id || !gone.has(doc.vehicle_id));

  const getStatusBadgeProps = (doc: DriverDocument) => {
    if (doc.is_verified) {
      return { variant: 'success' as const, label: t('verification.doc_verified'), icon: 'checkmark-circle' as const };
    }
    if (doc.rejection_reason) {
      return { variant: 'error' as const, label: t('verification.doc_rejected'), icon: 'close-circle' as const };
    }
    return { variant: 'warning' as const, label: t('verification.doc_pending'), icon: 'time-outline' as const };
  };

  const getSelfieStatusProps = (check: SelfieCheck) => {
    switch (check.status) {
      case 'passed': return { variant: 'success' as const, label: t('verification.passed'), icon: 'checkmark-circle' as const };
      case 'failed': return { variant: 'error' as const, label: t('verification.failed'), icon: 'close-circle' as const };
      case 'processing': return { variant: 'info' as const, label: t('verification.processing'), icon: 'sync-outline' as const };
      case 'expired': return { variant: 'neutral' as const, label: t('verification.expired'), icon: 'time-outline' as const };
      default: return { variant: 'warning' as const, label: t('verification.doc_pending'), icon: 'time-outline' as const };
    }
  };

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error) {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
        <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }} className="pt-4">
          <ProfileScreenHeader
            title={t('profile.documents', { defaultValue: 'Documentos' })}
            onBack={() => router.back()}
            backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
          />
          <ErrorState title={t('common.error', { defaultValue: 'Error' })} description={t(error)} onRetry={() => { setError(null); fetchData(); }} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: insets.bottom }}>
      <View className="pt-4">
        <ProfileScreenHeader
          title={t('profile.documents', { defaultValue: 'Documentos' })}
          onBack={() => router.back()}
          backAccessibilityLabel={t('back', { defaultValue: 'Volver' })}
        />

        {loading ? (
          <View className="items-center py-20">
            <ActivityIndicator size="large" color={colors.brand.orange} />
          </View>
        ) : listed.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title={t('verification.no_documents', { defaultValue: 'No hay documentos cargados' })}
            description={t('verification.no_documents_desc', { defaultValue: 'Aún no has cargado documentos de verificación' })}
          />
        ) : (
          <>
            {listed.flatMap((doc) => {
              const scoped = isVehicleDocument(doc.document_type);
              const vehicle = scoped ? vehicles?.find(v => v.id === doc.vehicle_id) : undefined;
              // With its vehicle not read, the document can still be sent again:
              // replace() reads them before it uploads.
              const target = scoped ? doc.vehicle_id ?? undefined : undefined;
              const label = vehicle ? vehicleShortLabel(vehicle, t)
                : t(vehicles && !target ? 'verification.vehicle_unavailable' : 'verification.vehicle_not_loaded');
              const matching = vehicle && vehicles ? vehicles.filter(v => vehicleShortLabel(v, t) === label)
                .sort((left, right) => left.id.localeCompare(right.id)) : [];
              const badgeProps = getStatusBadgeProps(doc);
              const isRejected = !doc.is_verified && !!doc.rejection_reason;
              const isPdf = doc.mime_type === 'application/pdf' || doc.file_name?.toLowerCase().endsWith('.pdf');

              return [
                <View key={doc.id} style={{ backgroundColor: palette.bg.elev1, borderColor: palette.line,
                  borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 12 }}>
                  {scoped && (
                    // Without the vehicle this is a notice, not the heading of the card.
                    <Text variant={vehicle ? 'body' : 'caption'} style={vehicle
                      ? { color: palette.ink.primary, fontWeight: '600', marginBottom: 8 }
                      : { color: palette.ink.secondary, marginBottom: 8 }}>
                      {vehicle && matching.length > 1
                        ? t('verification.vehicle_number', { label, number: matching.indexOf(vehicle) + 1 }) : label}
                    </Text>
                  )}
                  <View className="flex-row items-center">
                    <View className="w-10 h-10 rounded-xl items-center justify-center mr-3" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                      <Ionicons
                        name={isPdf ? 'document-text' : doc.is_verified ? 'checkmark-circle' : isRejected ? 'close-circle' : 'document-text'}
                        size={20}
                        color={doc.is_verified ? midnightEmber.state.success : isRejected ? midnightEmber.state.danger : midnightEmber.accent[500]}
                      />
                    </View>
                    <View className="flex-1">
                      <Text variant="body" color="primary">
                        {DOC_TYPE_KEY[doc.document_type] ? t(DOC_TYPE_KEY[doc.document_type]!) : doc.document_type}
                      </Text>
                      <Text variant="caption" color="secondary" className="mt-0.5" numberOfLines={1}>
                        {isPdf ? `PDF: ${doc.file_name}` : doc.file_name}
                      </Text>
                      {isRejected && doc.rejection_reason && (
                        <View className="flex-row items-start mt-1.5">
                          <Ionicons name="alert-circle" size={12} color={midnightEmber.state.danger} style={{ marginTop: 2, marginRight: 4 }} />
                          <Text variant="caption" color="error" className="flex-1">
                            {t('verification.rejection_reason', { reason: doc.rejection_reason })}
                          </Text>
                        </View>
                      )}
                    </View>
                    <View className="items-end ml-2">
                      <StatusBadge {...badgeProps} />
                      <Text variant="badge" color="secondary" className="mt-1.5">
                        {new Date(doc.uploaded_at).toLocaleDateString('es-CU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: cubaTimeZone(doc.uploaded_at) })}
                      </Text>
                    </View>
                  </View>

                  {isRejected && (scoped && !target ? (
                    <Button title={t('vehicles.title')} variant="outline" size="sm" className="mt-3"
                      onPress={() => router.push('/profile/vehicles')} />
                  ) : (
                    <Button
                      title={t('verification.reupload')}
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onPress={() => handleReupload({ docType: doc.document_type, vehicleId: target })}
                      disabled={reuploading !== null}
                      loading={reuploading === doc.document_type + ':' + (target ?? '')}
                    />
                  ))}

                  {doc.face_match_score != null && (
                    <View className="flex-row items-center mt-3 rounded-lg px-3 py-2" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                      <Ionicons name="scan-outline" size={14} color={midnightEmber.screen.text.tertiary} />
                      <Text variant="caption" color="secondary" className="ml-2 flex-1">
                        {t('verification.face_match', { defaultValue: 'Coincidencia facial' })}
                      </Text>
                      <View className="flex-1 h-1.5 rounded-full mx-2" style={{ backgroundColor: midnightEmber.screen.line.default }}>
                        <View
                          className="h-1.5 rounded-full"
                          style={{
                            width: `${Math.round(doc.face_match_score * 100)}%`,
                            backgroundColor: doc.face_match_score >= 0.7 ? colors.profit.high : doc.face_match_score >= 0.4 ? colors.profit.medium : colors.profit.low,
                          }}
                        />
                      </View>
                      <Text variant="badge" style={{ color: doc.face_match_score >= 0.7 ? colors.profit.high : colors.profit.medium }}>
                        {Math.round(doc.face_match_score * 100)}%
                      </Text>
                    </View>
                  )}
                </View>,
                // Next to the first one that was rejected, which is where the doubt is.
                assistant && doc === listed.find((one) => !one.is_verified && !!one.rejection_reason) ? (
                  <AssistantCard key="assistant" title={t('assistant.entry_documents')} character={assistant.character} style={{ marginBottom: 12 }} />
                ) : null,
              ];
            })}

            {selfieChecks.length > 0 && (
              <View className="mt-6">
                <Text variant="label" color="secondary" className="mb-3">
                  {t('verification.selfie_history', { defaultValue: 'Verificaciones de Selfie' })}
                </Text>
                {selfieChecks.map((check) => {
                  const badgeProps = getSelfieStatusProps(check);
                  return (
                    <Card theme="light" key={check.id} variant="surface" padding="sm" className="mb-2">
                      <View className="flex-row items-center">
                        <View className="w-8 h-8 rounded-lg items-center justify-center mr-3" style={{ backgroundColor: midnightEmber.screen.bg.sunken }}>
                          <Ionicons name="camera-outline" size={16} color={midnightEmber.screen.text.tertiary} />
                        </View>
                        <Text variant="caption" color="primary" className="flex-1">
                          {new Date(check.requested_at).toLocaleDateString('es-CU', {
                            day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(check.requested_at),
                          })}
                        </Text>
                        {check.face_match_score != null && (
                          <Text variant="badge" color="secondary" className="mr-2">
                            {Math.round(check.face_match_score * 100)}%
                          </Text>
                        )}
                        <StatusBadge {...badgeProps} />
                      </View>
                    </Card>
                  );
                })}
              </View>
            )}
          </>
        )}
      </View>
      </View>
    </Screen>
  );
}
