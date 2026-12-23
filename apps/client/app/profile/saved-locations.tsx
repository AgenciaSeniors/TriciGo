import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, FlatList, Alert, Pressable, RefreshControl, Platform, ScrollView } from 'react-native';
import Toast from 'react-native-toast-message';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { useTranslation } from '@tricigo/i18n';
import { colors, darkColors } from '@tricigo/theme';
import { customerService } from '@tricigo/api';
import { triggerHaptic, trimNotes, ADDRESS_NOTES_MAX, savedPlaceLabel, heldFixedSlot, kindAfterEdit, readErrorKey } from '@tricigo/utils';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';
import { useAuthStore } from '@/stores/auth.store';
import { useShownAddress } from '@/lib/useShownAddress';
import { createSavedPlaceList } from '@/lib/savedPlaceList';
import { useThemeStore } from '@/stores/theme.store';
import { useRecentAddresses } from '@/hooks/useRecentAddresses';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { ErrorState } from '@tricigo/ui/ErrorState';
import type { CustomerProfile, SavedLocation } from '@tricigo/types';
import type { GeoPoint } from '@tricigo/utils';
import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';

// Lazy-load map component (web only)
let SavedLocationsMapWeb: React.ComponentType<{
  locations: { label: string; address: string; latitude: number; longitude: number }[];
  selectMode?: boolean;
  onMapClick?: (lat: number, lng: number, address: string) => void;
  selectedIndex?: number | null;
  height?: number;
}> | null = null;

if (Platform.OS === 'web') {
  try {
    SavedLocationsMapWeb = require('@/components/SavedLocationsMapWeb').default;
  } catch { /* map not available */ }
}

export default function SavedLocationsScreen() {
  const { t } = useTranslation('common');
  const { shownAddress } = useShownAddress();
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const user = useAuthStore((s) => s.user);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The read of the pull whose spinner is turning.
  const [pulledRead, setPulledRead] = useState<number | null>(null);
  const [sheetVisible, setSheetVisible] = useState(false);
  // The place in the form, by its key in `places`; null for a new one.
  const [editingKey, setEditingKey] = useState<number | null>(null);
  const [newLabel, setNewLabel] = useState('');
  // 00578: fixed slot + details for the driver, saved with the place.
  const [newKind, setNewKind] = useState<'home' | 'work' | 'other'>('other');
  // TG-175: whether the rider tapped a Casa / Trabajo / Otro chip. Editing a
  // place without touching the chips keeps its slot (kindAfterEdit).
  const [kindChosen, setKindChosen] = useState(false);
  const [newDetails, setNewDetails] = useState('');
  // Deep link from the search panel's empty Casa / Trabajo row.
  const { kind: kindParam } = useLocalSearchParams<{ kind?: string }>();
  const [selectedAddress, setSelectedAddress] = useState<{ address: string; location: GeoPoint } | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // Which opening of the form this is: a save that ends late closes only its own.
  const formRef = useRef(0);
  const [mapSelectMode, setMapSelectMode] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const { recentAddresses } = useRecentAddresses();

  const isWeb = Platform.OS === 'web';

  // TG-458: what the changes start from, one per account. `locations` is what the screen draws.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const places = useMemo(createSavedPlaceList, [user?.id]);
  const placesRef = useRef(places);
  placesRef.current = places;

  // Only the newest read writes the screen: one that ends later, with places or
  // with a failure, is from before (TG-390). A pull counts once it answers: when
  // it fails it says nothing, and a load still pending decides.
  const startedReads = useRef(0);
  const latestRead = useRef(0);
  const showRead = useCallback((read: SavedLocation[]) => {
    places.read(read);
    setLocations(read);
  }, [places]);
  const loadLocations = useCallback(() => {
    if (!user) { setLoading(false); return; }
    const read = ++startedReads.current;
    latestRead.current = read;
    setLoading(true);
    customerService.ensureProfile(user.id).then((cp) => {
      if (read !== latestRead.current) return;
      setProfile(cp);
      showRead(cp.saved_locations ?? []);
      setError(null);
    }).catch((err) => {
      if (read === latestRead.current) setError(readErrorKey(err, 'rider.saved_locations'));
    }).finally(() => { if (read === latestRead.current) setLoading(false); });
  }, [user, showRead]);

  useEffect(() => {
    loadLocations();
  }, [loadLocations]);

  // A save or a delete just changed the list: a read that started before it holds
  // the old one, which the next save would write back whole (TG-390).
  const retireReads = () => {
    latestRead.current = ++startedReads.current;
    setLoading(false);
    setPulledRead(null);
  };

  const handleRefresh = useCallback(() => {
    if (!user) return;
    const read = ++startedReads.current;
    setPulledRead(read);
    customerService.ensureProfile(user.id).then((cp) => {
      if (read < latestRead.current) return;
      latestRead.current = read;
      setProfile(cp);
      showRead(cp.saved_locations ?? []);
      setError(null);
      setLoading(false);
    }).catch(() => {}).finally(() => setPulledRead((turning) => (turning === read ? null : turning)));
  }, [user, showRead]);

  // Linked from the search panel's empty Casa / Trabajo row: open the sheet
  // with the slot already chosen and a default label.
  useEffect(() => {
    if (kindParam !== 'home' && kindParam !== 'work') return;
    formRef.current += 1;
    setEditingKey(null);
    setNewKind(kindParam);
    setKindChosen(true);
    setNewLabel(kindParam === 'home'
      ? t('profile.location_kind_home', { defaultValue: 'Casa' })
      : t('profile.location_kind_work', { defaultValue: 'Trabajo' }));
    setNewDetails('');
    setSelectedAddress(null);
    setSheetVisible(true);
    // Only on arrival with the param — not on every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindParam]);

  const closeForm = () => {
    setSheetVisible(false);
    setNewLabel('');
    setNewKind('other');
    setNewDetails('');
    setSelectedAddress(null);
    setEditingKey(null);
    setMapSelectMode(false);
  };

  /** Sends a change to the list and shows the result. Null when its place was gone and nothing was sent. */
  const sendChange = (profileId: string, change: Parameters<typeof places.write>[0]) =>
    places.write(change, async (next) => {
      await customerService.updateProfile(profileId, { saved_locations: next });
      // Another account signed in meanwhile: its list stays on the screen.
      if (places !== placesRef.current) return;
      retireReads();
      setLocations(next);
    });

  const handleSave = async () => {
    if (!profile || !newLabel.trim() || !selectedAddress || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const form = formRef.current;
    const label = newLabel.trim();
    const point = {
      label,
      address: selectedAddress.address,
      latitude: selectedAddress.location.latitude,
      longitude: selectedAddress.location.longitude,
    };
    const details = trimNotes(newDetails);
    const entry = (kind: SavedLocation['kind'] | null): SavedLocation => ({ ...point, ...(kind ? { kind } : {}), details });
    try {
      // TG-175: a place saved before `kind` existed holds Casa / Trabajo by
      // its label; an edit that leaves the chips alone keeps that slot.
      const saved = await sendChange(profile.id, editingKey !== null
        ? places.replacing(editingKey, (current, index) => entry(
          kindAfterEdit(current[index]!, heldFixedSlot(current, index), kindChosen ? newKind : null, label),
        ))
        : (current) => [...current, entry(newKind)]);
      if (form === formRef.current) closeForm();
      if (!saved) {
        // Deleted while its form was open: it does not come back.
        Toast.show({ type: 'error', text1: t('web.location_edit_gone', { defaultValue: 'Esta ubicación ya se eliminó. No se guardaron los cambios.' }) });
        return;
      }
      Toast.show({ type: 'success', text1: t('profile.location_saved', { defaultValue: 'Ubicación guardada' }) });
      triggerHaptic('success');
    } catch {
      Toast.show({ type: 'error', text1: t('errors.saved_locations_failed') });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = (place: SavedLocation) => {
    const key = places.keyOf(place);
    triggerHaptic('warning');
    Alert.alert('', t('profile.delete_location_confirm'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('delete'),
        style: 'destructive',
        onPress: async () => {
          if (!profile) return;
          try {
            const saved = await sendChange(profile.id, places.without(key));
            // Gone already, or changed on another device: the list shows what there is.
            if (!saved) return;
            // UX: silent delete success left the user wondering if the
            // row vanished because of a network error — add a confirm
            // toast + light haptic so the action feels complete.
            triggerHaptic('success');
            Toast.show({
              type: 'success',
              text1: t('profile.saved_location_deleted', { defaultValue: 'Ubicación eliminada' }),
              visibilityTime: 1800,
            });
          } catch {
            Toast.show({ type: 'error', text1: t('errors.saved_locations_failed') });
          }
        },
      },
    ]);
  };

  const handleOpenSheet = (index?: number) => {
    formRef.current += 1;
    if (index !== undefined && locations[index]) {
      const loc = locations[index]!;
      setEditingKey(places.keyOf(loc));
      setNewLabel(loc.label);
      // The chip shows the slot the place holds today, legacy rows included.
      setNewKind(loc.kind ?? heldFixedSlot(locations, index) ?? 'other');
      setKindChosen(false);
      setNewDetails(loc.details ?? '');
      setSelectedAddress({
        address: loc.address,
        location: { latitude: loc.latitude, longitude: loc.longitude },
      });
    } else {
      setEditingKey(null);
      setNewKind('other');
      setKindChosen(true);
      setNewDetails('');
      setNewLabel('');
      setSelectedAddress(null);
    }
    setMapSelectMode(false);
    setSheetVisible(true);
  };

  const handleMapClick = useCallback((lat: number, lng: number, address: string) => {
    setSelectedAddress({ address, location: { latitude: lat, longitude: lng } });
    setMapSelectMode(false);
    // Reopen the form with the point that was just picked. Without this the
    // web path was a dead end: "Elegir en el mapa" closed the sheet, and the
    // only ways back in — "Agregar ubicación" and the empty-state action —
    // both run handleOpenSheet(), whose no-index branch calls
    // setSelectedAddress(null) and throws the point away (the edit branch
    // overwrites it with the row's own address). So on web the picked
    // location could never actually be saved. The native path already does
    // this in ConfirmLocationScreen.onConfirm.
    setSheetVisible(true);
  }, []);

  const editingIndex = editingKey === null ? -1 : locations.findIndex((loc) => places.keyOf(loc) === editingKey);

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error) {
    return (
      <Screen bg="cuban" padded>
        <View className="pt-4 flex-1">
          <ScreenHeader title={t('profile.saved_locations_title')} onBack={() => router.back()} />
          <ErrorState title={t('errors.generic_title', { defaultValue: 'Error' })} description={t(error)} onRetry={() => { setError(null); loadLocations(); }} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban" padded>
      <View className="pt-4 flex-1">
        <ScreenHeader title={t('profile.saved_locations_title')} onBack={() => router.back()} />

        {/* Map (web only) */}
        {isWeb && SavedLocationsMapWeb && !loading && (
          <SavedLocationsMapWeb
            locations={locations.map((l) => ({
              label: l.label,
              address: l.address,
              latitude: l.latitude,
              longitude: l.longitude,
            }))}
            selectMode={mapSelectMode}
            onMapClick={handleMapClick}
            selectedIndex={editingIndex < 0 ? null : editingIndex}
          />
        )}

        <FlatList
          data={locations}
          keyExtractor={(_, i) => String(i)}
          refreshControl={
            <RefreshControl refreshing={pulledRead !== null} onRefresh={handleRefresh} tintColor="#FF4D00" />
          }
          renderItem={({ item, index }) => (
            <Card variant="outlined" padding="md" className="mb-2">
              <View className="flex-row items-center justify-between">
                <View className="flex-1 mr-3">
                  {/* TG-105: "Home" shows as Casa, and a place saved without a
                      resolved address never shows its coordinates. */}
                  <Text variant="body" className="font-medium">
                    {savedPlaceLabel(item, {
                      home: t('profile.location_kind_home', { defaultValue: 'Casa' }),
                      work: t('profile.location_kind_work', { defaultValue: 'Trabajo' }),
                    })}
                  </Text>
                  <Text variant="bodySmall" color="secondary">
                    {shownAddress(item.address)}
                  </Text>
                </View>
                <View className="flex-row items-center gap-3">
                  <Pressable
                    onPress={() => handleOpenSheet(index)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('profile.edit_location', { defaultValue: 'Editar ubicación' })}
                  >
                    <Ionicons name="pencil-outline" size={18} color={isDark ? darkColors.text.secondary : colors.neutral[500]} />
                  </Pressable>
                  <Pressable
                    onPress={() => handleDelete(item)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('delete')}
                  >
                    <Ionicons name="trash-outline" size={20} color={isDark ? darkColors.text.secondary : colors.neutral[500]} />
                  </Pressable>
                </View>
              </View>
            </Card>
          )}
          ListEmptyComponent={
            loading ? (
              <View>
                <SkeletonListItem />
                <SkeletonListItem />
                <SkeletonListItem />
              </View>
            ) : (
              <EmptyState
                icon="location-outline"
                title={t('profile.no_saved_locations')}
                description={t('profile.no_saved_locations_desc', { defaultValue: 'Guarda tus direcciones frecuentes para reservar más rápido.' })}
                action={{ label: t('profile.add_location'), onPress: () => handleOpenSheet() }}
              />
            )
          }
        />

        <Button
          title={t('profile.add_location')}
          variant="primary"
          size="lg"
          fullWidth
          onPress={() => handleOpenSheet()}
          className="mt-4"
        />
      </View>

      <BottomSheet avoidKeyboard visible={sheetVisible} onClose={() => { setSheetVisible(false); setEditingKey(null); setMapSelectMode(false); }}>
        {/* TG-327: the whole form scrolls inside the sheet's height cap, so the
            note and Save stay reachable with the keyboard open on a short screen.
            "handled" lets the first tap on a suggestion or Save reach it. */}
        <ScrollView
          testID="saved-location-editor-scroll"
          style={{ flexShrink: 1 }}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
        <Text className="text-lg font-bold mb-4">
          {editingKey !== null
            ? t('profile.edit_location', { defaultValue: 'Editar ubicación' })
            : t('profile.add_location')}
        </Text>
        <Input
          label={t('profile.location_label')}
          placeholder={t('profile.location_label_placeholder')}
          value={newLabel}
          onChangeText={setNewLabel}
        />
        {/* Fixed slot: Casa / Trabajo get a permanent row at the top of the search. */}
        <View className="flex-row gap-2 mt-3">
          {(['home', 'work', 'other'] as const).map((k) => {
            const active = newKind === k;
            const icon = k === 'home' ? 'home-outline' : k === 'work' ? 'briefcase-outline' : 'star-outline';
            const label = k === 'home'
              ? t('profile.location_kind_home', { defaultValue: 'Casa' })
              : k === 'work'
                ? t('profile.location_kind_work', { defaultValue: 'Trabajo' })
                : t('profile.location_kind_other', { defaultValue: 'Otro' });
            return (
              <Pressable
                key={k}
                onPress={() => {
                  setNewKind(k);
                  setKindChosen(true);
                  if (k !== 'other' && !newLabel.trim()) setNewLabel(label);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                className="flex-1 flex-row items-center justify-center py-2 rounded-lg border"
                style={{ borderColor: active ? colors.brand.orange : colors.neutral[200], backgroundColor: active ? 'rgba(255,77,0,0.08)' : 'transparent', minHeight: 40 }}
              >
                <Ionicons name={icon} size={16} color={active ? colors.brand.orange : colors.neutral[500]} />
                <Text variant="bodySmall" className="ml-1" style={{ color: active ? colors.brand.orange : colors.neutral[700] }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text variant="bodySmall" color="secondary" className="mt-3 mb-2">
          {t('profile.location_address')}
        </Text>
        <AddressSearchInput
          placeholder={t('profile.location_address_placeholder', { defaultValue: 'Buscar dirección...' })}
          selectedAddress={selectedAddress?.address ?? null}
          onSelect={(address, location) => setSelectedAddress({ address, location })}
          recentAddresses={recentAddresses}
          showUseMyLocation
          // TG-176: here the rider picks this place's address only; the
          // Casa / Trabajo shortcuts would open another editor from this one.
          showFixedPlaces={false}
        />

        {/* Pick from map button */}
        <Pressable
          onPress={() => {
            if (isWeb && SavedLocationsMapWeb) {
              setMapSelectMode(!mapSelectMode);
              setSheetVisible(false);
            } else {
              // Native: open ConfirmLocationScreen
              setSheetVisible(false);
              setShowMapPicker(true);
            }
          }}
          className="flex-row items-center justify-center py-3 mt-3 rounded-lg border"
          style={{
            borderColor: colors.neutral[200],
            backgroundColor: 'transparent',
            minHeight: 44,
          }}
        >
          <Ionicons name="map-outline" size={18} color={colors.brand.orange} />
          <Text variant="bodySmall" className="ml-2 font-medium" style={{ color: colors.brand.orange }}>
            {t('profile.pick_from_map', { defaultValue: 'Elegir en el mapa' })}
          </Text>
        </Pressable>

        {/* Selected address from map */}
        {selectedAddress && (
          <View className="flex-row items-center mt-3 p-3 rounded-lg bg-green-50">
            <Ionicons name="checkmark-circle" size={18} color="#16a34a" />
            <Text variant="bodySmall" className="ml-2 flex-1 text-green-700" numberOfLines={2}>
              {shownAddress(selectedAddress.address)}
            </Text>
          </View>
        )}

        {/* 00578: details for the driver, saved with the place and prefilled
            into every ride to it. */}
        <View className="mt-3">
          <Input
            label={t('profile.location_details', { defaultValue: 'Detalles para el conductor' })}
            placeholder={t('profile.location_details_placeholder', { defaultValue: 'Ej: #302 apto 4, edificio azul, tocar el timbre' })}
            value={newDetails}
            onChangeText={setNewDetails}
            multiline
            numberOfLines={2}
            maxLength={ADDRESS_NOTES_MAX}
            style={{ minHeight: 64, textAlignVertical: 'top' }}
          />
        </View>

        <View className="flex-row gap-3 mt-4">
          <View className="flex-1">
            <Button
              title={t('cancel')}
              variant="outline"
              size="lg"
              fullWidth
              onPress={() => { setSheetVisible(false); setEditingKey(null); setMapSelectMode(false); }}
            />
          </View>
          <View className="flex-1">
            <Button
              title={t('save')}
              variant="primary"
              size="lg"
              fullWidth
              loading={saving}
              disabled={saving || !newLabel.trim() || !selectedAddress}
              disabledReason={[
                !newLabel.trim() && t('profile.location_name_missing'),
                !selectedAddress && t('profile.location_address_missing'),
              ].filter(Boolean).join(' ')}
              onPress={handleSave}
            />
          </View>
        </View>
        </ScrollView>
      </BottomSheet>

      {/* Native map picker — fullscreen overlay */}
      {showMapPicker && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100 }}>
          <ConfirmLocationScreen
            mode="pickup"
            initialLocation={selectedAddress?.location ?? null}
            onConfirm={(address, location) => {
              setSelectedAddress({ address, location });
              setShowMapPicker(false);
              setSheetVisible(true);
            }}
            onClose={() => {
              setShowMapPicker(false);
              setSheetVisible(true);
            }}
          />
        </View>
      )}
    </Screen>
  );
}
