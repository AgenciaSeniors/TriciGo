import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { rideService, serverNowMs, useFeatureFlag } from '@tricigo/api';
import { Button } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import type { FareEstimate, RiderAssistantAction, SavedLocation, ServiceTypeSlug } from '@tricigo/types';
import { fixedPlaceNamed, formatCUP, formatScheduledAt, isLocationInCuba, quoteMoment, resolveFixedPlaces, savedPlaceLabel, scheduledForecastMessage, scheduleProblem } from '@tricigo/utils';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { ScheduleRideRow } from '@/components/ScheduleRideRow';
import { phonePosition } from '@/hooks/usePickupFromGps';
import { useRecentAddresses } from '@/hooks/useRecentAddresses';
import { useSavedLocations } from '@/hooks/useSavedLocations';
import { useHasSignupPromotion } from '@/hooks/useSignupPromotion';
import { useTokens } from '@/hooks/useTokens';
import { isTooCloseToRide, MIN_RIDE_DISTANCE_M, tooFarToRide } from '@/lib/bookingCta';
import { bookingRoom, hasWrittenBooking } from '@/lib/bookingRoom';
import { startPickupFromGps } from '@/lib/pickupFromGps';
import { useShownAddress } from '@/lib/useShownAddress';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore, type LocationDraft } from '@/stores/ride.store';
import { Box, Quiet } from './parts';

type Quote = Extract<RiderAssistantAction, { type: 'quote' }>;
type End = 'from' | 'to';
/** `automatic`: where the phone is, and nobody chose it. */
interface Place extends LocationDraft { name?: string; automatic?: true }

const ROOM_KEYS = { open: 'assistant.quote_tap', busy: 'assistant.quote_busy', unrated: 'assistant.quote_unrated' } as const;
const VEHICLES: readonly ServiceTypeSlug[] = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'];

/**
 * The price of a trip (TG-38). The assistant only said from where, to where and when, in the passenger's
 * words: each place is one they saved or one they choose here. The price is the one of the booking
 * (getLocalFareEstimate), and a tap opens that booking, where the trip is looked at and confirmed.
 */
export function QuoteCard({ action, onBook, onWheelShown }: { action: Quote; onBook: () => void; onWheelShown: (end: View) => void }) {
  const { t, i18n } = useTranslation('rider');
  const tokens = useTokens();
  const { shownAddress } = useShownAddress();
  const { savedLocations } = useSavedLocations();
  const { recentAddresses } = useRecentAddresses();
  const canSchedule = useFeatureFlag('scheduled_rides_enabled');
  const promo = useHasSignupPromotion();
  const userId = useAuthStore((s) => s.user?.id);
  const room = useRideStore((s) => bookingRoom(s, userId));
  const [chosen, setChosen] = useState<Partial<Record<End, Place>>>({});
  const [searching, setSearching] = useState<End | null>(null);
  const [at, setAt] = useState(() => quoteMoment(action.when, serverNowMs()));
  // An hour that was said and not understood is not now: there is no price until they say it.
  const [whenAsked, setWhenAsked] = useState(action.unclear.includes('when'));
  const [read, setRead] = useState<{ key: string; prices: readonly FareEstimate[] } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const saved = resolveFixedPlaces(savedLocations);
  const names = { home: t('common:profile.location_kind_home'), work: t('common:profile.location_kind_work') };
  const asked = (end: End): Place | null => {
    const kind = fixedPlaceNamed(action[end]);
    const place: SavedLocation | undefined = kind ? saved[kind] : undefined;
    return place ? { address: place.address, location: { latitude: place.latitude, longitude: place.longitude }, ...(place.details && { notes: place.details }), name: savedPlaceLabel(place, names) } : null;
  };
  const from = chosen.from ?? asked('from');
  const to = chosen.to ?? asked('to');

  // Nothing was said of where they leave from: where they are, if the app can already know it. What was
  // said and not understood is theirs to choose.
  const unclearOrigin = action.unclear.includes('from');
  const hasOrigin = useRef(false);
  hasOrigin.current = from !== null;
  useEffect(() => {
    if (action.from || unclearOrigin) return;
    return startPickupFromGps({
      ...phonePosition,
      pickupIsPending: () => !hasOrigin.current,
      pendingLocation: () => null,
      fill: (address, location) => setChosen((now) => (now.from ? now : { ...now, from: { address, location, automatic: true } })),
      setAddress: () => {},
    });
  }, [action.from, unclearOrigin]);

  const a = from?.location;
  const b = to?.location;
  const hour = at ? scheduleProblem(at, serverNowMs()) : null;
  const wrong = !a || !b ? null
    : !isLocationInCuba(a.latitude, a.longitude) ? t('ride.out_of_area_pickup_msg')
      : !isLocationInCuba(b.latitude, b.longitude) ? t('ride.out_of_area_dropoff_msg')
        : isTooCloseToRide(a, b) ? `${t('ride.too_close_cta')}. ${t('ride.too_close_hint', { meters: MIN_RIDE_DISTANCE_M })}`
          : tooFarToRide(a, b) ? t('ride.too_far_cta') : null;
  // One too far to be scheduled still has a price; one in ten minutes is for the row of the hour to say.
  const trip = a && b && !wrong && !whenAsked && (hour === null || hour === 'too_far') ? [a.latitude, a.longitude, b.latitude, b.longitude, at?.toISOString() ?? ''].join() : null;
  const key = trip && `${trip}#${attempt}`;
  useEffect(() => {
    if (!key) return;
    const [pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, scheduled_at] = key.split('#')[0]!.split(',');
    let current = true;
    const params = { pickup_lat: Number(pickup_lat), pickup_lng: Number(pickup_lng), dropoff_lat: Number(dropoff_lat), dropoff_lng: Number(dropoff_lng), ...(scheduled_at && { scheduled_at }) };
    void Promise.all(VEHICLES.map((slug) => rideService.getLocalFareEstimate({ ...params, service_type: slug }).catch(() => null)))
      .then((estimates) => { if (current) setRead({ key, prices: estimates.filter((one) => one !== null) }); });
    return () => { current = false; };
  }, [key]);

  const open = (serviceType: ServiceTypeSlug) => {
    if (!from || !to) return;
    onBook();
    useRideStore.getState().startBooking({ pickup: endpoint(from), dropoff: endpoint(to), scheduledAt: at, serviceType, pickupChosen: !from.automatic });
    // Back to the tab that is already open: another home would track the location twice.
    router.dismissTo('/(tabs)');
  };
  const book = (serviceType: ServiceTypeSlug) => {
    if (!hasWrittenBooking(useRideStore.getState())) { open(serviceType); return; }
    Alert.alert(t('assistant.quote_replace_title'), t('assistant.quote_replace_body'), [
      { text: t('assistant.quote_replace_no'), style: 'cancel' },
      { text: t('assistant.quote_replace_yes'), onPress: () => open(serviceType) },
    ]);
  };

  if (searching) {
    const other = searching === 'from' ? to : from;
    return (
      <Box testID="assistant-quote">
        <Quiet icon="arrow-back" title={t('common:back')} onPress={() => setSearching(null)} />
        <Text variant="body" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{t(searching === 'from' ? 'ride.enter_pickup' : 'ride.where_to')}</Text>
        <AddressSearchInput
          key={searching}
          autoExpand
          autoFocus
          initialQuery={chosen[searching] || fixedPlaceNamed(action[searching]) ? undefined : action[searching] ?? undefined}
          near={other?.location ?? null}
          placeholder={t(searching === 'from' ? 'ride.enter_pickup' : 'ride.where_to')}
          savedLocations={savedLocations}
          recentAddresses={recentAddresses}
          showUseMyLocation={searching === 'from'}
          onSelect={(address, location, meta) => {
            setChosen((now) => ({ ...now, [searching]: { address, location, ...(meta?.notes && { notes: meta.notes }), ...(meta?.fromGps && { automatic: true as const }), ...(meta?.confirmPin && { unconfirmed: meta.zoneLike ? 'zone' : 'pin' }) } }));
            setSearching(null);
          }}
        />
      </Box>
    );
  }

  const end = (which: End, place: Place | null) => {
    const label = t(which === 'from' ? 'assistant.quote_from' : 'assistant.quote_to');
    const said = fixedPlaceNamed(action[which]) ? null : action[which];
    const value = place ? [place.name, shownAddress(place.address)].filter(Boolean).join(' · ') : said ?? t('assistant.quote_choose');
    return (
      <Pressable onPress={() => setSearching(which)} accessibilityRole="button" accessibilityLabel={[`${label}: ${value}`, !place && said ? t('assistant.quote_choose') : null].filter(Boolean).join('. ')}>
        <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{label}</Text>
            <Text variant="body" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{value}</Text>
            {!place && said ? <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t('assistant.quote_choose')}</Text> : null}
          </View>
          <Ionicons name={place ? 'pencil-outline' : 'search-outline'} size={20} color={place ? tokens.ink.secondary : colors.brand.orange} />
        </View>
      </Pressable>
    );
  };

  // Never the prices of another trip: not even while the ones of this are on their way.
  const prices = key && read?.key === key ? read.prices : null;
  // What it would cost if it rains is of one vehicle, and here there are four: it only says that it can change.
  const estimate = prices?.[0] ? { ...prices[0], fare_if_rain_cup: undefined } : null;
  // A day that cannot be booked, or not from this phone yet: the price is only an idea.
  const idea = at !== null && (hour === 'too_far' || !canSchedule);
  // The row of the hour says what the forecast does to the price, except on those days.
  const forecast = idea ? scheduledForecastMessage(estimate, formatCUP) : null;
  return (
    <Box testID="assistant-quote">
      {end('from', from)}
      <View style={{ height: 1, backgroundColor: tokens.line }} />
      {end('to', to)}
      <View style={{ height: 1, backgroundColor: tokens.line }} />
      {/* What was understood is always said, also when it is for now: nobody can foresee every way to say an hour. */}
      {whenAsked ? <Text variant="body" style={{ color: tokens.ink.primary }}>{t(canSchedule ? 'assistant.quote_when_unclear' : 'assistant.quote_when_now_only')}</Text>
        : <Text variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{at ? t('assistant.quote_when', { when: formatScheduledAt(at, i18n.language) }) : t('assistant.quote_now')}</Text>}
      {canSchedule ? <ScheduleRideRow value={at} onChange={(next) => { setAt(next); setWhenAsked(false); }} formatPrice={formatCUP} estimate={estimate} onWheelShown={onWheelShown} /> : null}
      {whenAsked || (at && !canSchedule) ? <Button title={t('assistant.quote_for_now')} variant="outline" fullWidth onPress={() => { setAt(null); setWhenAsked(false); }} /> : null}
      {wrong ? <Text variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.primary }}>{wrong}</Text> : null}
      {key && !prices ? <Text variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.secondary }}>{t('assistant.quote_loading')}</Text> : null}
      {prices && !estimate ? (
        <>
          <Text variant="body" accessibilityLiveRegion="polite" style={{ color: tokens.ink.primary }}>{t('assistant.quote_failed')}</Text>
          <Button title={t('assistant.try_again')} variant="outline" fullWidth onPress={() => setAttempt((now) => now + 1)} />
        </>
      ) : null}
      {estimate ? (
        <>
          {idea ? <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t('assistant.quote_estimate')}</Text> : null}
          {forecast ? <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t(`common:${forecast.key}`, { ...forecast })}</Text> : null}
          {estimate.surge_multiplier > 1 ? (
            <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{at ? t('assistant.quote_weather') : `${t('assistant.quote_weather_now')} ${t('assistant.quote_weather')}`}</Text>
          ) : null}
          {prices!.map((one) => <Price key={one.service_type} estimate={one} onPress={idea || room !== 'open' ? undefined : () => book(one.service_type)} />)}
          {!idea && (from?.unconfirmed || to?.unconfirmed) ? <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t('assistant.quote_point')}</Text> : null}
          {promo && !idea ? <Text variant="bodySmall" style={{ color: tokens.ink.primary }}>{t('assistant.quote_promo')}</Text> : null}
          {idea ? null : <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t(ROOM_KEYS[room])}</Text>}
        </>
      ) : null}
    </Box>
  );
}

const endpoint = ({ name: _name, automatic: _automatic, ...place }: Place): LocationDraft => place;

function Price({ estimate, onPress }: { estimate: FareEstimate; onPress?: () => void }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const name = t(`service_type.${estimate.service_type}` as const);
  const price = formatCUP(estimate.estimated_fare_cup);
  const row = (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 10, borderWidth: 1, borderColor: tokens.line, paddingHorizontal: 12, paddingVertical: 8 }}>
      <Text variant="body" style={{ flex: 1, color: tokens.ink.primary }}>{name}</Text>
      <Text variant="body" style={{ color: tokens.ink.primary, fontWeight: '700' }}>{price}</Text>
      {onPress ? <Ionicons name="chevron-forward" size={18} color={tokens.ink.secondary} /> : null}
    </View>
  );
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${name}, ${price}`}>{row}</Pressable>
    : <View accessible accessibilityLabel={`${name}, ${price}`}>{row}</View>;
}
