import React, { useCallback, useRef, useState } from 'react';
import { View, Image, Pressable, Alert, ActivityIndicator } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { useTranslation } from '@tricigo/i18n';
import { cubanLight, cubanDark, colors, midnightEmber, SCREEN_GUTTER } from '@tricigo/theme';
import { driverService } from '@tricigo/api';
import { MAX_VEHICLES_PER_DRIVER, readErrorKey } from '@tricigo/utils';
import type { Vehicle } from '@tricigo/types';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { changeWorkVehicle } from '@/services/workVehicle';
import { vehicleErrorText, vehiclePlateLabel, vehicleShortLabel, vehicleTypeLabel } from '@/lib/vehicleLabel';
import { vehicleTypeImage } from '@/components/vehicle/vehicleConfigs';

/** The ride states in which the driver cannot change or delete the vehicle he works with. */
const TRIP_IN_PROGRESS = new Set(['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']);

/**
 * 00745: "Mis vehículos". Each vehicle with its review status; the one the
 * driver works with first. He chooses another approved one offline and
 * without a trip, edits, sets cargo, deletes, and adds up to three.
 */
export default function VehiclesScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const isDark = usePageScheme() === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const driverId = useDriverStore((s) => s.profile?.id);
  const driverStatus = useDriverStore((s) => s.profile?.status);
  const isOnline = useDriverStore((s) => s.isOnline);
  const tripStatus = useDriverRideStore((s) => s.activeTrip?.status);
  const onTrip = !!tripStatus && TRIP_IN_PROGRESS.has(tripStatus);

  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // One action at a time, and only the last read counts: an answer that comes
  // late must not put back what the driver already changed.
  const acting = useRef(false);
  const lastRead = useRef(0);

  const load = useCallback(() => {
    if (!driverId) return;
    const read = ++lastRead.current;
    driverService
      .getVehicles(driverId)
      .then((list) => {
        if (read !== lastRead.current) return;
        setVehicles(list);
        setError(null);
      })
      .catch((err) => { if (read === lastRead.current) setError(readErrorKey(err, 'driver/vehicles')); });
  }, [driverId]);

  // The list changes behind the screen: a review, an edit, a new vehicle.
  useRefreshOnFocus(load);

  const act = useCallback(async (vehicle: Vehicle, action: () => Promise<string>) => {
    if (acting.current) return;
    acting.current = true;
    setBusyId(vehicle.id);
    try {
      Toast.show({ type: 'success', text1: await action() });
    } catch (err) {
      Alert.alert('', vehicleErrorText(err, t));
    } finally {
      acting.current = false;
      setBusyId(null);
      // After a failure too: the server may have done it and the answer got lost.
      load();
    }
  }, [load, t]);

  const choose = useCallback((vehicle: Vehicle) => act(vehicle, async () => {
    await changeWorkVehicle(
      vehicle.driver_id,
      () => driverService.setCurrentVehicle(vehicle.id),
      () => ({ ...vehicle, is_active: true }),
    );
    return t('vehicles.chosen_ok', {
      vehicle: vehicleShortLabel(vehicle, t),
      defaultValue: 'Ahora trabajas con: {{vehicle}}.',
    });
  }), [act, t]);

  const remove = useCallback((vehicle: Vehicle) => {
    Alert.alert(
      t('vehicles.remove_title', { defaultValue: '¿Eliminar este vehículo?' }),
      t('vehicles.remove_body', {
        defaultValue: 'Ya no podrás trabajar con él. Los viajes que hiciste con él no cambian.',
      }),
      [
        { text: t('cancel', { ns: 'common', defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('vehicles.remove', { defaultValue: 'Eliminar' }),
          style: 'destructive',
          onPress: () => act(vehicle, async () => {
            await changeWorkVehicle(vehicle.driver_id, () => driverService.removeVehicle(vehicle.id), () => null);
            return t('vehicles.removed_ok', { defaultValue: 'Vehículo eliminado.' });
          }),
        },
      ],
    );
  }, [act, t]);

  // TG-329: a failed first read keeps the screen and its header, so Back stays.
  if (error && !vehicles) {
    return (
      <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
        <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: 32 + insets.bottom }} className="pt-4">
          <ProfileScreenHeader
            title={t('vehicles.title', { defaultValue: 'Mis vehículos' })}
            onBack={() => router.back()}
          />
          <ErrorState title={t('common:errors.generic_title', { defaultValue: 'Error' })} description={t(error)} onRetry={load} />
        </View>
      </Screen>
    );
  }

  const chosen = vehicles?.find((v) => v.is_active) ?? null;
  const canAdd = driverStatus === 'approved' && (vehicles?.length ?? 0) < MAX_VEHICLES_PER_DRIVER;
  // Why "Trabajar con este" is off right now (the server checks the same).
  const chooseBlocker = onTrip
    ? t('vehicles.choose_trip_hint', { defaultValue: 'Termina el viaje en curso para cambiar de vehículo.' })
    : isOnline
      ? t('vehicles.choose_offline_hint', { defaultValue: 'Desconéctate para cambiar de vehículo.' })
      : null;

  return (
    <Screen scroll bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ flex: 1, backgroundColor: palette.bg.paper, paddingHorizontal: SCREEN_GUTTER, paddingBottom: 32 + insets.bottom }} className="pt-4">
        <ProfileScreenHeader
          title={t('vehicles.title', { defaultValue: 'Mis vehículos' })}
          onBack={() => router.back()}
        />

        {vehicles === null ? (
          <ActivityIndicator color={colors.brand.orange} className="mt-8" />
        ) : (
          <>
            {!chosen && vehicles.length > 0 && (
              <View
                style={{ backgroundColor: palette.bg.elev2, borderRadius: 14, padding: 12, marginBottom: 12, flexDirection: 'row', alignItems: 'center' }}
              >
                <Ionicons name="information-circle-outline" size={18} color={colors.brand.orange} />
                <Text style={{ color: palette.ink.primary, fontSize: 13, marginLeft: 8, flex: 1 }}>
                  {t('vehicles.none_chosen', { defaultValue: 'Elige con qué vehículo trabajas para poder conectarte.' })}
                </Text>
              </View>
            )}

            {vehicles.length === 0 && (
              <Text variant="body" color="secondary" className="text-center mt-8">
                {t('vehicles.empty', { defaultValue: 'Todavía no tienes vehículos.' })}
              </Text>
            )}

            {vehicles.map((vehicle) => (
              <VehicleCard
                key={vehicle.id}
                vehicle={vehicle}
                busy={busyId === vehicle.id}
                locked={busyId !== null}
                chooseBlocker={chooseBlocker}
                onChoose={() => { void choose(vehicle); }}
                onEdit={() => router.push({ pathname: '/profile/edit-vehicle', params: { vehicleId: vehicle.id } })}
                onCargo={() => router.push({ pathname: '/profile/cargo-settings', params: { vehicleId: vehicle.id } })}
                onRemove={() => remove(vehicle)}
                removeBlocked={vehicle.is_active && (isOnline || onTrip)}
                palette={palette}
                isDark={isDark}
                t={t}
              />
            ))}

            {canAdd ? (
              <View style={{ marginTop: 8 }}>
                <Button
                  title={t('vehicles.add', { defaultValue: 'Agregar vehículo' })}
                  onPress={() => router.push('/profile/add-vehicle')}
                  fullWidth
                  size="lg"
                />
              </View>
            ) : driverStatus === 'approved' ? (
              <Text variant="caption" color="secondary" className="text-center mt-2">
                {t('vehicles.limit_reached', { max: MAX_VEHICLES_PER_DRIVER, defaultValue: 'Puedes tener hasta {{max}} vehículos.' })}
              </Text>
            ) : driverStatus === 'suspended' ? (
              // The server refuses it (vehicle_add_while_suspended). A suspended driver reaches this
              // screen only while he finishes a trip; the layout sends him to the suspended screen.
              <Text variant="caption" color="secondary" className="text-center mt-2">
                {t('vehicles.add_suspended', { defaultValue: 'Tu cuenta está suspendida: para agregar un vehículo, escribe a soporte.' })}
              </Text>
            ) : null}
          </>
        )}
      </View>
    </Screen>
  );
}

type Palette = typeof cubanLight | typeof cubanDark;

function VehicleCard({
  vehicle,
  busy,
  locked,
  chooseBlocker,
  removeBlocked,
  onChoose,
  onEdit,
  onCargo,
  onRemove,
  palette,
  isDark,
  t,
}: {
  vehicle: Vehicle;
  /** The action running is on this vehicle. */
  busy: boolean;
  /** An action is running, on this vehicle or another. */
  locked: boolean;
  chooseBlocker: string | null;
  removeBlocked: boolean;
  onChoose: () => void;
  onEdit: () => void;
  onCargo: () => void;
  onRemove: () => void;
  palette: Palette;
  isDark: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  // Rows read before 00745 have no review_status: the vehicle he works with was approved with him.
  const status = vehicle.review_status ?? (vehicle.is_active ? 'approved' : 'pending');
  const statusText =
    status === 'approved'
      ? t('vehicles.status_approved', { defaultValue: 'Aprobado' })
      : status === 'pending'
        ? t('vehicles.status_pending', { defaultValue: 'En revisión' })
        : vehicle.review_reason
          ? t('vehicles.status_rejected', { reason: vehicle.review_reason, defaultValue: 'Rechazado: {{reason}}' })
          : t('vehicles.status_rejected_no_reason', { defaultValue: 'Rechazado' });
  const statusColor =
    status === 'approved' ? midnightEmber.state.success : status === 'pending' ? midnightEmber.state.warning : midnightEmber.state.danger;
  const details = [vehicle.make, vehicle.model, vehicle.color, vehicle.year ? String(vehicle.year) : '']
    .filter((x) => x && x.trim())
    .join(' · ');
  const canChoose = status === 'approved' && !vehicle.is_active;

  return (
    <View
      testID={`vehicle-card-${vehicle.id}`}
      style={{
        backgroundColor: palette.bg.elev1,
        borderRadius: 16,
        padding: 14,
        marginBottom: 12,
        borderWidth: vehicle.is_active ? 2 : 1,
        borderColor: vehicle.is_active ? colors.brand.orange : palette.line,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: isDark ? 0.4 : 0.06,
        shadowRadius: 8,
        elevation: 2,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {vehicleTypeImage(vehicle.type) ? (
          <Image source={vehicleTypeImage(vehicle.type)!} style={{ width: 56, height: 44, marginRight: 12 }} resizeMode="contain" />
        ) : null}
        <View style={{ flex: 1 }}>
          <Text style={{ color: palette.ink.primary, fontSize: 16, fontWeight: '700' }}>
            {vehicleTypeLabel(vehicle.type, t)} · {vehiclePlateLabel(vehicle, t)}
          </Text>
          {!!details && (
            <Text style={{ color: palette.ink.secondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
              {details}
            </Text>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 10 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: statusColor, marginRight: 6 }} />
              <Text style={{ color: palette.ink.secondary, fontSize: 12, fontWeight: '600' }}>{statusText}</Text>
            </View>
            {vehicle.is_active && (
              <Text style={{ color: colors.brand.orange, fontSize: 12, fontWeight: '700' }}>
                {t('vehicles.chosen', { defaultValue: 'Trabajas con este' })}
              </Text>
            )}
          </View>
          {status === 'pending' && (
            <Text style={{ color: palette.ink.secondary, fontSize: 12, marginTop: 4 }}>
              {t('vehicles.pending_hint', { defaultValue: 'Te avisaremos cuando lo revisemos.' })}
            </Text>
          )}
          {status === 'rejected' && (
            <Text style={{ color: palette.ink.secondary, fontSize: 12, marginTop: 4 }}>
              {t('vehicles.rejected_hint', { defaultValue: 'Corrígelo o sube otro documento y vuelve a revisión.' })}
            </Text>
          )}
          {vehicle.sport_status ? (
            <Text testID={`vehicle-sport-${vehicle.id}`} style={{ color: palette.ink.secondary, fontSize: 12, marginTop: 4 }}>
              {vehicle.sport_status === 'approved'
                ? t('vehicles.sport_badge_approved', { defaultValue: 'Moto deportiva: aprobada' })
                : vehicle.sport_status === 'pending'
                  ? t('vehicles.sport_badge_pending', { defaultValue: 'Moto deportiva: en revisión' })
                  : vehicle.sport_reason
                    ? t('vehicles.sport_badge_rejected', { reason: vehicle.sport_reason, defaultValue: 'Moto deportiva: no aprobada ({{reason}})' })
                    : t('vehicles.sport_badge_rejected_no_reason', { defaultValue: 'Moto deportiva: no aprobada' })}
            </Text>
          ) : null}
        </View>
      </View>

      {canChoose && (
        <View style={{ marginTop: 12 }}>
          <Button
            title={t('vehicles.choose', { defaultValue: 'Trabajar con este' })}
            onPress={onChoose}
            disabled={!!chooseBlocker || locked}
            loading={busy}
            fullWidth
          />
          {!!chooseBlocker && (
            <Text style={{ color: palette.ink.secondary, fontSize: 12, marginTop: 6, textAlign: 'center' }}>
              {chooseBlocker}
            </Text>
          )}
        </View>
      )}

      {/* They take another line when they do not fit: "Editar" went out of the card on a small phone with large text. */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', marginTop: 10, columnGap: 18, rowGap: 12 }}>
        <CardAction icon="create-outline" label={t('vehicles.edit', { defaultValue: 'Editar' })} onPress={onEdit} disabled={locked} palette={palette} />
        <CardAction icon="cube-outline" label={t('vehicles.cargo', { defaultValue: 'Carga' })} onPress={onCargo} disabled={locked} palette={palette} />
        <CardAction
          icon="trash-outline"
          label={t('vehicles.remove', { defaultValue: 'Eliminar' })}
          onPress={onRemove}
          disabled={locked || removeBlocked}
          danger
          palette={palette}
        />
      </View>
    </View>
  );
}

function CardAction({
  icon,
  label,
  onPress,
  disabled,
  danger,
  palette,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  palette: Palette;
}) {
  const tint = danger ? midnightEmber.state.danger : palette.ink.secondary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={{ flexDirection: 'row', alignItems: 'center', opacity: disabled ? 0.4 : 1 }}
    >
      <Ionicons name={icon} size={16} color={tint} />
      <Text
        color={danger ? 'error' : undefined}
        style={[{ fontSize: 13, fontWeight: '600', marginLeft: 4 }, !danger && { color: palette.ink.secondary }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
