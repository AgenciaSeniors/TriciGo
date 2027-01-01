import React, { useState, useEffect, useRef } from 'react';
import { View, Pressable, Share, Animated, ScrollView, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as Notifications from 'expo-notifications';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { useAndroidKeyboardInset } from '@tricigo/ui/KeyboardAwareView';
import { TALLER_KEYBOARD, useAndroidFieldReveal } from '@tricigo/ui/useAndroidKeyboardRoom';
import { useRevealFocusedField } from '@tricigo/ui/useRevealFocusedField';
import { formatCUP, generateReceiptHTML, triggerSelection, triggerHaptic, trackEvent, getErrorMessage, logger, buildShareUrl, riderChargedTotal, rideFareBreakdown, formatRideAmount, rideAmountsInTriciCoin, settledSplitFare, isCompanyChargeUnknown, sayFigure, confirmedFigure, estimatedFigure, TIP_PERCENT_OPTIONS, tipAmountForPercent, formatPhoneForDisplay } from '@tricigo/utils';
import { RIDE_CONFIG } from '@/config/ride';
import { useShownAddress } from '@/lib/useShownAddress';
import { useTranslation } from '@tricigo/i18n';
import { reviewService } from '@tricigo/api/services/review';
import { sendReviewOrQueue } from '@tricigo/api/lib/offlineMutations';
import { checkTip, giveTip, rideService, serverRefused, notificationService, rideReceiptErrorReason, useFeatureFlag, getSupabaseClient, deliveryService, type TipOutcome } from '@tricigo/api';
import { useRideFareRecord } from '@tricigo/api/hooks/useRideFareRecord';
import { useKeptReview } from '@tricigo/api/hooks/useKeptReview';
import type { DeliveryDetails } from '@tricigo/api';
import { colors, darkColors } from '@tricigo/theme';
import { useRideStore } from '@/stores/ride.store';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { useRevealOnOpen } from '@/hooks/useRevealOnOpen';
import { useRideStops } from '@/hooks/useRideStops';
import { noteRatingForStoreReview } from '@/lib/storeReview';
import { DriverCard } from '@tricigo/ui/DriverCard';
import { Input } from '@tricigo/ui/Input';
import { Ionicons } from '@expo/vector-icons';
import { ConfettiOverlay } from '@/components/ConfettiOverlay';
import { FareLines } from '@/components/FareLines';
import { Motion, PopIn, useMotionLevel } from '@tricigo/ui/motion';
import { DeliveryProofCard } from '@/components/DeliveryProofCard';
import { RidePaymentLine } from '@/components/RidePaymentLine';
import { useRideSplitsRead } from '@/hooks/useRideSplitsRead';
import { useTokens } from '@/hooks/useTokens';
import { celebratesFirstRide, completionTitleKey, isDeliveryRide, ratedTitleKey, rideCopyKey } from '@/lib/deliveryCopy';
import { loadDeliveryProof } from '@/lib/deliveryProof';
import { tipKeeper } from '@/lib/tipKeeper';
import { rideFlowContentEndPadding } from '@/lib/rideFlowLayout';
import { tabBarHeight } from '@/lib/tabBar';
import type { RideSplit } from '@tricigo/types';

const LIST_TOP_PADDING = 32;
const LIST_END_PADDING = 16;
/** How often the ride is read again while nobody knows how its tip ended. */
const TIP_RECHECK_MS = 15_000;

// Fallback tags in case DB fetch fails
const FALLBACK_POSITIVE_TAGS = [
  'clean_vehicle', 'great_conversation', 'expert_navigation', 'smooth_driving', 'went_above_and_beyond',
];
const FALLBACK_NEGATIVE_TAGS = [
  'dirty_vehicle', 'unsafe_driving', 'rude_behavior', 'wrong_route', 'long_wait',
];

// `label` and `checked` are for screen readers: each star used to be read as
// a bare "★", without saying how many stars it gives (QA R2-14).
function AnimatedStar({ filled, onPress, delay = 0, label, checked }: {
  filled: boolean;
  onPress: () => void;
  delay?: number;
  label: string;
  checked: boolean;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const fillAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (filled) {
      setTimeout(() => {
        Animated.parallel([
          Motion.spring(scale, { toValue: 1.3, friction: 3, useNativeDriver: true }),
          Motion.timing(fillAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
        ]).start(() => {
          Motion.spring(scale, { toValue: 1, friction: 5, useNativeDriver: true }).start();
        });
      }, delay);
    } else {
      fillAnim.setValue(0);
      scale.setValue(1);
    }
  }, [filled]);

  const color = fillAnim.interpolate({ inputRange: [0, 1], outputRange: ['#D1D5DB', colors.primary[500]] });

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Animated.Text style={{ fontSize: 32, color }}>★</Animated.Text>
      </Animated.View>
    </Pressable>
  );
}

/**
 * Under the amount of a tip come its preview and "Dar propina", 111 points with the usual letter.
 * With only the amount in view, the button right under it was "Listo", which leaves without the tip.
 * It is the room asked for on Android before they appear; then the button itself is measured.
 */
const UNDER_THE_TIP = 124;

export function RideCompleteView() {
  const { fontScale } = useWindowDimensions();
  const { t, i18n } = useTranslation('rider');
  const { shownAddress } = useShownAddress();
  const insets = useSafeAreaInsets();
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const tokens = useTokens();
  const activeRide = useRideStore((s) => s.activeRide);
  const fareRecord = useRideFareRecord(activeRide);
  const rideWithDriver = useRideStore((s) => s.rideWithDriver);
  // R6-08: the finished ride listed only pickup → dropoff, without its stops.
  const stops = useRideStops(activeRide?.id, (n) => t('ride.stop_n', { n, defaultValue: 'Parada {{n}}' }));
  const splits = useRideStore((s) => s.splits);
  const addSplit = useRideStore((s) => s.addSplit);
  const updateSplit = useRideStore((s) => s.updateSplit);
  const addConfirmedTip = useRideStore((s) => s.addConfirmedTip);
  const resetAll = () => {
    const state = useRideStore.getState();
    if ((state.guestRidesEnabled || state.trackingRideSlots) && activeRide?.id) state.dismissRide(activeRide.id);
    else state.resetAll();
  };
  const userId = useAuthStore((s) => s.user?.id);
  // TG-334: rated without a connection. It counts, so the stars are not offered again.
  const reviewKept = useKeptReview(activeRide?.id, userId);

  // QA R9-05: a delivery ends with who received the package, not like a ride.
  const isDelivery = isDeliveryRide(activeRide);
  const [deliveryDetails, setDeliveryDetails] = useState<DeliveryDetails | null>(null);
  useEffect(() => {
    if (!activeRide?.id || !isDelivery) {
      setDeliveryDetails(null);
      return;
    }
    let cancelled = false;
    // A failed read resolves to null: the proof is extra, the screen works without it.
    void loadDeliveryProof(activeRide.id, isDelivery, (id) => deliveryService.getDeliveryDetails(id))
      .then((dd) => { if (!cancelled) setDeliveryDetails(dd); });
    return () => { cancelled = true; };
  }, [activeRide?.id, isDelivery]);

  const [selectedRating, setSelectedRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  // TG-107: the list scrolls on its own (the home tab's Screen no longer does on this step),
  // so it reveals the whole field being typed in itself, as Screen did: the comment and the
  // custom tip (iOS; TG-150).
  const listRef = useRef<ScrollView>(null);
  const listContentRef = useRef<View>(null);
  // "Dar propina" appears with the first digit, with the keyboard already up: an iPhone cut it.
  const tipButtonRef = useRef<View>(null);
  const revealOnIphone = useRevealFocusedField(listRef, listContentRef, tipButtonRef);
  // TG-479: on Android "Enviar calificación" stayed under the keyboard. The buttons are not in the
  // list, so the whole view ends over it: the list gets shorter and they stay right under it. The
  // view ends on the tab bar, which the keyboard covers too, and Android leaves the navigation bar out.
  // The keyboard may grow without telling: that much stays free, or it covers part of "Omitir".
  const keyboard = useAndroidKeyboardInset(listContentRef);
  const covered = keyboard + insets.bottom - tabBarHeight('completed', 'index', insets.bottom);
  const endPadding = rideFlowContentEndPadding(insets.bottom);
  const viewEnd = keyboard > 0 ? Math.max(endPadding, covered + TALLER_KEYBOARD) : endPadding;
  const revealField = useAndroidFieldReveal(listRef, listContentRef, keyboard > 0 ? 0 : null, UNDER_THE_TIP, tipButtonRef);
  const [tipSent, setTipSent] = useState(false);
  const [sendingTip, setSendingTip] = useState(false);
  // `sendingTip` arrives with the next render: a second tap before it would send another tip.
  const tipping = useRef(false);
  // Sent, and nobody knows how it ended: it is not offered again (giveTip.ts). `checked`: nor after asking.
  const [tipUnknown, setTipUnknown] = useState<false | 'lost' | 'checked'>(false);
  const [tipNote, setTipNote] = useState<'again' | 'storage' | null>(null);
  // What came of a tip is said under its button, where "Listo" covers the list: it is brought into view (TG-18).
  const { sectionRef: tipNoticeRef } = useRevealOnOpen(tipNote ?? tipUnknown, 16, { list: { listRef } });
  // The answer can arrive once the rider rated or left, and then only a toast can say it.
  const tipCardShown = useRef(true);
  useEffect(() => {
    tipCardShown.current = !submitted;
    return () => { tipCardShown.current = false; };
  }, [submitted]);
  const [receiptEmailed, setReceiptEmailed] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  // BUG-291: gate the download button while the PDF is generating so
  // the user gets feedback (was silently no-op on failure).
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);
  const [isFirstRide, setIsFirstRide] = useState(false);
  // Cross-review R1-01: a delivery never gets the first-ride celebration.
  const celebrate = celebratesFirstRide(isDelivery, isFirstRide);
  const [showTipConfetti, setShowTipConfetti] = useState(false);
  const [customTipOpen, setCustomTipOpen] = useState(false);
  const [customTipValue, setCustomTipValue] = useState('');
  // Selected preset tip amount (TRC). Null until the rider picks a % chip;
  // a custom value lives in customTipValue. Either way the confirm button
  // echoes the exact amount before charging — so "what you'll add" is
  // always on screen (the old UI hid it behind a bare input).
  const [selectedTipAmount, setSelectedTipAmount] = useState<number | null>(null);
  const [receiptActionsOpen, setReceiptActionsOpen] = useState(false);
  const [positiveTags, setPositiveTags] = useState<string[]>(FALLBACK_POSITIVE_TAGS);
  const [negativeTags, setNegativeTags] = useState<string[]>(FALLBACK_NEGATIVE_TAGS);
  const categorizedRatingsEnabled = useFeatureFlag('categorized_ratings_enabled');
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.8)).current;
  const tipScaleAnim = useRef(new Animated.Value(1)).current;
  const still = useMotionLevel() === 'basic';
  const router = useRouter();

  // Fetch dynamic tag definitions from DB
  useEffect(() => {
    Promise.all([
      reviewService.getTagDefinitions('rider_to_driver', 'positive'),
      reviewService.getTagDefinitions('rider_to_driver', 'negative'),
    ]).then(([pos, neg]) => {
      if (pos.length > 0) setPositiveTags(pos.map((t) => t.key));
      if (neg.length > 0) setNegativeTags(neg.map((t) => t.key));
    }).catch(() => { /* use fallback tags */ });
  }, []);

  // U3.1: Check if this is the user's first completed ride.
  // BUG-288: the previous fetch asked for pageSize=1 and then checked
  // `rides.length <= 1`. That predicate was ALWAYS true: the API can
  // never return more rows than pageSize, so `length` was at most 1
  // and `<= 1` matched even users with 100+ trips. Result: every
  // completed ride showed "Tu primer viaje con TriciGo!" with the
  // first-ride flourish. Fetch pageSize=2 so we can distinguish "user
  // has 0 or 1 ride total" (first ride) from "user has 2+" (not first).
  useEffect(() => {
    if (userId) {
      rideService.getRideHistory(userId, 0, 2).then((rides) => {
        // < 2 means the API returned fewer than the page size, i.e. the
        // user truly has fewer than 2 completed rides — this one is
        // the first.
        setIsFirstRide(rides.length < 2);
      }).catch(() => {});
    }
  }, [userId]);

  // Subscribe to real-time split updates (payment confirmations post-ride)
  const splitChannelRef = useRef<any>(null);
  // The summary waits for a read of this ride; a failed read retries on its own, and a
  // realtime change reads again at once (TG-111 R1). Shared with the active ride (TG-109).
  const { splitsRead, readAgainIfFailed } = useRideSplitsRead(activeRide);
  useEffect(() => {
    // Clean up previous subscription
    if (splitChannelRef.current) {
      const supabase = getSupabaseClient();
      supabase.removeChannel(splitChannelRef.current);
      splitChannelRef.current = null;
    }

    if (!activeRide?.id || !activeRide.is_split) return;

    splitChannelRef.current = rideService.subscribeToSplits(
      activeRide.id,
      // Bugfix: realtime callback payload is typed Record<string, unknown>
      // (Supabase generic). Cast to RideSplit for the store; the row shape
      // is stable at runtime, only the callback signature is opaque.
      (newSplit) => { if (newSplit?.id) { addSplit(newSplit as unknown as RideSplit); readAgainIfFailed(); } },
      (updatedSplit) => { if (updatedSplit?.id) { updateSplit(updatedSplit as unknown as RideSplit); readAgainIfFailed(); } },
    );

    return () => {
      if (splitChannelRef.current) {
        const supabase = getSupabaseClient();
        supabase.removeChannel(splitChannelRef.current);
        splitChannelRef.current = null;
      }
    };
  }, [activeRide?.id, activeRide?.is_split, addSplit, updateSplit, readAgainIfFailed]);

  // Never attach feedback the rider did not select. A change within the
  // same group keeps deliberate choices, switching groups or hiding clears them.
  const ratingCategory = selectedRating ? (selectedRating >= 4 ? 'positive' : 'negative') : null;
  useEffect(() => {
    setSelectedTags([]);
  }, [ratingCategory, categorizedRatingsEnabled, activeRide?.id]);

  // TG-330: the fixed skip button shrinks the list while the comment mounts.
  // Wait for both new layouts, in either order, and reveal the form only once.
  const scrollOffset = useRef(0);
  const openingFare = useRef<{ viewport?: number; bottom?: number; shown?: boolean; touched?: boolean; cue?: number }>({});
  const starsTop = useRef<number | null>(null);
  const starsBottom = useRef<number | null>(null);
  const listSize = useRef({ viewport: 0, content: 0 });
  const [starsBelow, setStarsBelow] = useState(false);
  const reveal = useRef<{ viewport?: number; bottom?: number } | null>(null);
  useEffect(() => () => { reveal.current = null; openingFare.current = {}; }, [activeRide?.id]);

  // Large text can put the total below the first viewport, behind the fixed actions.
  // Reveal it once, after both layouts, without moving a list the rider already touched.
  function revealOpeningFare() {
    const pending = openingFare.current;
    if (fontScale <= 1.3 || pending.shown || !pending.viewport || !pending.bottom || keyboard > 0 || (selectedRating ?? 0) > 0) return;
    pending.shown = true;
    // Split fares have an extra caption and Android's enlarged glyphs need more
    // clearance from the fixed actions than the regular single-line total.
    const clearance = (activeRide?.is_split ? 24 : 16) + (pending.cue ?? 0);
    const target = Math.max(0, LIST_TOP_PADDING + pending.bottom + clearance - pending.viewport);
    if (target > scrollOffset.current) {
      scrollOffset.current = target;
      listRef.current?.scrollTo({ y: target, animated: false });
      noteStars();
    }
  }

  // With a long summary (the first ride, a surcharge, a small phone) the list ends before the stars,
  // right over "Listo", and nothing said that there was more. Then a line over its end names them and
  // brings them up. It covers the list instead of making it shorter: nothing moves when it goes.
  function noteStars() {
    const { viewport } = listSize.current;
    setStarsBelow(viewport > 0 && starsBottom.current !== null
      && LIST_TOP_PADDING + starsBottom.current > scrollOffset.current + viewport);
  }
  function showStars() {
    openingFare.current.touched = openingFare.current.shown = true;
    // The stars first and what follows them, the tip, as far as the list goes: an iPhone scrolls past its end.
    const { viewport, content } = listSize.current;
    const end = LIST_TOP_PADDING + content + LIST_END_PADDING - viewport;
    listRef.current?.scrollTo({ y: Math.min(LIST_TOP_PADDING + (starsTop.current ?? 0) - 16, end), animated: true });
  }

  function revealRating() {
    const pending = reveal.current;
    if (!pending?.viewport || !pending.bottom || starsTop.current === null) return;
    reveal.current = null;
    // Both children are relative to the same content view. If tips or large
    // text make the form taller than the viewport, keep the stars visible.
    const target = LIST_TOP_PADDING + Math.min(starsTop.current, pending.bottom - pending.viewport);
    if (target > scrollOffset.current) listRef.current?.scrollTo({ y: target, animated: true });
  }

  // TG-177: the tag choices on screen right now. Only these can be sent: a tag the
  // rider cannot see (categories off, a late catalogue that moved it) never is.
  const visibleTagOptions = categorizedRatingsEnabled && selectedRating
    ? (selectedRating >= 4 ? positiveTags : negativeTags).slice(0, 3)
    : [];

  const settleTip = (rideId: string, outcome: TipOutcome, unknown: 'lost' | 'checked' = 'lost') => {
    // Somebody else can sign in on this phone while the answer is on its way.
    const sameAccount = () => useAuthStore.getState().user?.id === userId;
    if (!sameAccount()) return;
    setTipUnknown(outcome.kind === 'unknown' ? (outcome.read ? unknown : 'lost') : false);
    setTipNote(outcome.kind === 'again' || outcome.kind === 'storage' ? outcome.kind : null);
    if (outcome.kind !== 'given') {
      const { kind } = outcome;
      if (kind === 'balance') Toast.show({ type: 'error', text1: t('ride.tip_no_balance') });
      // What the server says is in English.
      else if (kind === 'failed' && serverRefused(outcome.error)) Toast.show({ type: 'error', text1: t('ride.tip_failed') });
      else if (kind === 'failed') Toast.show({ type: 'error', text1: t('common.error'), text2: getErrorMessage(outcome.error, t) });
      else if (!tipCardShown.current && kind === 'storage') Toast.show({ type: 'error', text1: t('ride.tip_failed') });
      else if (!tipCardShown.current && kind !== 'open') Toast.show({ type: 'info', text1: t('ride.tip_unknown_title'), text2: t('ride.tip_check_wallet') });
      else if (kind === 'unknown' && unknown === 'checked' && !outcome.read) Toast.show({ type: 'error', text1: t('common.error'), text2: t('common:errors.network') });
      return;
    }
    setTipSent(true);
    if (outcome.amount !== null) addConfirmedTip(rideId, outcome.amount);
    if (!outcome.charged && outcome.amount !== null) {
      Toast.show({ type: 'info', text1: t('ride.tip_already_sent'), text2: t('ride.tip_already_sent_detail', { amount: activeRide ? formatRideAmount(activeRide, outcome.amount) : outcome.amount }) });
      return;
    }
    // The total shows what the ride has on the server: until 00818 another device can tip at the same time.
    rideService.getRideTip(rideId).then((total) => { if (sameAccount()) addConfirmedTip(rideId, total); }).catch(() => undefined);
    setShowTipConfetti(true);
    triggerHaptic('success');
    // U3.3: Tip thank-you animation (shrink → grow → settle)
    Animated.sequence([
      Motion.spring(tipScaleAnim, { toValue: 0.9, friction: 5, useNativeDriver: true }),
      Motion.spring(tipScaleAnim, { toValue: 1.1, friction: 5, useNativeDriver: true }),
      Motion.spring(tipScaleAnim, { toValue: 1, friction: 5, useNativeDriver: true }),
    ]).start();
    Toast.show({ type: 'success', text1: t('ride.tip_sent_confirmation') });
  };

  // Not for a ride that already has its tip: the one whose answer was lost shows up when the ride is read
  // again, also after closing the app.
  const takesTip = !!activeRide && activeRide.payment_method !== 'cash' && !((activeRide.tip_amount ?? 0) > 0);
  // Back on the ride after closing the app, or this screen, with a tip on its way.
  useEffect(() => {
    if (!activeRide?.id || !takesTip) return;
    const rideId = activeRide.id;
    let alive = true;
    const busy = () => !alive || tipping.current;
    void (async () => {
      const keeper = tipKeeper();
      if ((await keeper.read(rideId)) !== 'sent' || busy()) return;
      setTipUnknown('lost');
      const outcome = await checkTip(rideId, keeper);
      if (!busy()) settleTip(rideId, outcome);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the ride it opens with
  }, [activeRide?.id]);

  // It can land later, or the connection can come back.
  const tipWaits = takesTip && !tipSent && (!!tipUnknown || tipNote === 'again');
  useEffect(() => {
    if (!activeRide?.id || !tipWaits) return;
    const rideId = activeRide.id;
    let alive = true;
    const timer = setInterval(() => {
      void checkTip(rideId, tipKeeper()).then((outcome) => {
        const news = outcome.kind === 'given' || (!!tipUnknown && outcome.kind !== 'unknown');
        if (alive && !tipping.current && news) settleTip(rideId, outcome);
      });
    }, TIP_RECHECK_MS);
    return () => { alive = false; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settleTip is new on every render
  }, [activeRide?.id, tipWaits, tipUnknown]);

  // Submit-success bounce animation. Hook must run before any early-return
  // to satisfy rules-of-hooks; activeRide guard is checked just below.
  useEffect(() => {
    if (submitted && still) {
      fadeAnim.setValue(1);
      scaleAnim.setValue(1);
      return;
    }
    if (submitted) {
      // U3.1: Bigger bounce for first ride
      if (celebrate) scaleAnim.setValue(0.5);
      const anim = Animated.parallel([
        Motion.timing(fadeAnim, { toValue: 1, duration: 220, useNativeDriver: true }),
        Motion.spring(scaleAnim, { toValue: 1, friction: 4, tension: 40, useNativeDriver: true }),
      ]);
      anim.start();
      return () => anim.stop();
    }
  }, [submitted, still, fadeAnim, scaleAnim, celebrate]);

  if (!activeRide) return null;

  // BUG-fare-display-parity: "Total cobrado" debe incluir el tip que el
  // rider agregó vía add_tip RPC. `final_fare_cup` solo no es source-of-truth
  // porque el RPC no la actualiza al sumar tip (el wallet sí debita
  // final_fare + tip, pero la UI mostraba solo final_fare → discrepancia).
  // TG-102 R1-02: the number is the CUP field (final_fare_trc holds USD cents on rides completed
  // before 00379: "475 TriciCoin" for 4,308), in the ride's unit (formatRideAmount).
  const fareCup = riderChargedTotal(activeRide);
  const splitBreakdown = splitsRead ? settledSplitFare(activeRide, splits) : null;
  // TG-109: until the server writes final_fare_cup the figure is the estimate, and says so.
  const shownCup = splitBreakdown?.requesterTrc ?? fareCup;
  const fareDisplay = sayFigure(
    activeRide.final_fare_cup == null ? estimatedFigure(shownCup) : confirmedFigure(shownCup),
    (cup) => (splitBreakdown || activeRide.is_split ? formatCUP(cup) : formatRideAmount(activeRide, cup)),
  )!;
  const splitsById = new Map(splits.map((s) => [s.id, s] as const));
  const showSplitCard = splitBreakdown != null;
  const hasDriver = !!activeRide.driver_id && !!rideWithDriver?.driver_user_id;

  // Tip block: percentage chips are computed off the clean fare (no tip
  // added yet at this point). 1 TRC = 1 CUP, so the CUP fare doubles as
  // the TRC base. When there's no fare to take a % of, fall back to the
  // free-amount field only.
  const tipFareBase = activeRide.final_fare_cup ?? activeRide.estimated_fare_cup ?? 0;
  const showTipPctChips = tipFareBase > 0;
  const tipCustomAmount = parseInt(customTipValue || '0', 10) || 0;
  // The amount the confirm button will charge: the typed value when the
  // custom field is in use, otherwise the picked chip.
  const tipConfirmAmount = (customTipOpen || !showTipPctChips) ? tipCustomAmount : (selectedTipAmount ?? 0);
  const tipConfirmValid = tipConfirmAmount > 0 && tipConfirmAmount <= RIDE_CONFIG.MAX_TIP_AMOUNT;

  const runTip = async (action: () => Promise<TipOutcome>, unknown?: 'checked') => {
    if (tipping.current) return;
    tipping.current = true;
    setSendingTip(true);
    setTipNote(null);
    try {
      settleTip(activeRide.id, await action(), unknown);
    } finally {
      tipping.current = false;
      setSendingTip(false);
    }
  };

  const seeWallet = <Button title={t('ride.tip_see_wallet')} variant="ghost" size="md" fullWidth onPress={() => router.push('/(tabs)/wallet')} className="mt-1" />;

  const handleTip = (amount: number) => {
    if (!userId || !activeRide) return;
    // X2.5: Validate tip amount
    if (amount <= 0 || amount > RIDE_CONFIG.MAX_TIP_AMOUNT) {
      Toast.show({ type: 'error', text1: t('errors.invalid_tip', { ns: 'common', defaultValue: 'Monto de propina inválido' }) });
      return;
    }
    const rideId = activeRide.id;
    void runTip(() => giveTip({ rideId, userId, amount }, tipKeeper()));
  };

  const handleSubmitReview = async () => {
    if (hasSubmitted) return;
    if (!selectedRating || !userId || !rideWithDriver?.driver_user_id) return;
    const submittedTags = selectedTags.filter((tag) => visibleTagOptions.includes(tag));
    setSubmitting(true);
    try {
      const delivery = await sendReviewOrQueue({
        ride_id: activeRide.id,
        reviewer_id: userId,
        reviewee_id: rideWithDriver.driver_user_id,
        rating: selectedRating as 1 | 2 | 3 | 4 | 5,
        comment: comment.trim() || undefined,
        tags: submittedTags.length > 0 ? submittedTags : undefined,
      });
      setHasSubmitted(true);
      setSubmitted(true);
      if (delivery === 'already') {
        Toast.show({ type: 'info', text1: t('offline_banner.review_already', { ns: 'common' }) });
        return;
      }
      if (delivery === 'queued') {
        Toast.show({ type: 'info', text1: t('offline_banner.review_queued', { ns: 'common' }), text2: t('offline_banner.queued_note', { ns: 'common' }) });
      }
      triggerHaptic('success');
      trackEvent('ride_rated', { ride_id: activeRide.id, rating: selectedRating });

      const { guestRidesEnabled, trackingRideSlots } = useRideStore.getState();
      if (guestRidesEnabled || trackingRideSlots) useRideStore.getState().clearRideReview(activeRide.id);

      // F009: Clear pending review — review submitted successfully
      AsyncStorage.removeItem('@tricigo/pending_review_ride_id').catch(() => {});

      // A good trip earns a store rating request, but not right after this one (TG-114):
      // the prompter keeps it for a calm moment later and never throws.
      void noteRatingForStoreReview({ rating: selectedRating, minRating: 4 });

      // Cancel rating reminder if it was scheduled
      const reminderId = useRideStore.getState().ratingReminderId;
      if (reminderId) {
        Notifications.cancelScheduledNotificationAsync(reminderId).catch(() => {});
        useRideStore.getState().setRatingReminderId(null);
      }
      // F009: User must tap "Listo" manually — no auto-reset
    } catch (err) {
      // BUG-264: serialize the error properly so logs don't show
      // "[object Object]". String(err) returns "[object Object]" for
      // non-Error values (e.g. Supabase error responses).
      const errMsg = err instanceof Error
        ? err.message
        : (() => { try { return JSON.stringify(err); } catch { return String(err); } })();
      logger.error('Error submitting review', { error: errMsg });
      Toast.show({ type: 'error', text1: t('errors.review_submit_failed', { ns: 'common' }) });
      // BUG-069: Clear rating reminder on review submission error to avoid stale notifications
      const reminderId = useRideStore.getState().ratingReminderId;
      if (reminderId) {
        Notifications.cancelScheduledNotificationAsync(reminderId).catch(() => {});
        useRideStore.getState().setRatingReminderId(null);
      }
      setSubmitting(false);
    }
  };

  const handleDownloadReceipt = async () => {
    if (!activeRide || downloadingReceipt) return;
    setDownloadingReceipt(true);
    // Receipt download was failing on every ride; the catch logged
    // String(err) — "[object Object]" for Supabase/native errors — which
    // hid the cause. Tag each stage so the log + Toast name the failing
    // step and carry the real message (serialised, BUG-264 pattern).
    let stage: 'fetch' | 'render' | 'print' | 'share' = 'fetch';
    try {
      const data = await rideService.getReceiptData(activeRide.id, 'passenger');
      stage = 'render';
      const html = generateReceiptHTML({ ...data, pickupAddress: shownAddress(data.pickupAddress), dropoffAddress: shownAddress(data.dropoffAddress) }, i18n.language);
      stage = 'print';
      const { uri } = await Print.printToFileAsync({ html, base64: false });
      stage = 'share';
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: t('ride.receipt_dialog_title', { defaultValue: 'Recibo de TriciGo' }) });
      } else {
        // Print succeeded but Sharing is unavailable on this device.
        // BUG-291: tell the rider the PDF was generated so they don't
        // think the button is broken (previous behavior: silent no-op).
        Toast.show({
          type: 'info',
          text1: t('ride.receipt_saved', { defaultValue: 'Recibo guardado' }),
          text2: t('ride.receipt_saved_subtitle', {
            defaultValue: 'Compartir no está disponible en este dispositivo.',
          }),
        });
      }
    } catch (err) {
      // BUG-291: surface failures via Toast. Was silently logged.
      const detail = err instanceof Error
        ? err.message
        : (() => { try { return JSON.stringify(err); } catch { return String(err); } })();
      logger.error('Receipt generation failed', { stage, error: detail });
      Toast.show({
        type: 'error',
        text1: t('ride.receipt_error', { defaultValue: 'No se pudo generar el recibo' }),
        text2: t('ride.receipt_error_subtitle', { defaultValue: 'Prueba de nuevo en un momento.' }),
      });
    } finally {
      setDownloadingReceipt(false);
    }
  };

  const handleEmailReceipt = async () => {
    if (!activeRide || !userId) return;
    setSendingEmail(true);
    try {
      await notificationService.sendRideReceipt(activeRide.id, 'rider', i18n.language);
      setReceiptEmailed(true);
      Toast.show({ type: 'success', text1: t('ride.receipt_emailed', { defaultValue: 'Recibo enviado a tu email' }) });
    } catch (err) {
      // TG-3: "sent" only when the receipt went out; otherwise say why.
      const reason = rideReceiptErrorReason(err);
      logger.warn('Receipt e-mail not sent', { reason, code: (err as { code?: string } | null)?.code });
      Toast.show({
        type: 'error',
        text1: t('ride.receipt_email_failed', { defaultValue: 'No se pudo enviar el recibo' }),
        text2: reason === 'no_proven_email'
          ? t('ride.receipt_email_no_proven', { defaultValue: 'Confirma tu correo para recibir el recibo.' })
          : reason === 'rate_limited'
            ? t('ride.receipt_email_rate_limited', { defaultValue: 'Espera un rato y vuelve a intentarlo.' })
            : t('ride.receipt_email_try_again', { defaultValue: 'Prueba de nuevo en un momento.' }),
      });
    } finally {
      setSendingEmail(false);
    }
  };

  if (submitted) {
    return (
      <Animated.View style={{ flex: 1, paddingTop: 32, alignItems: 'center', justifyContent: 'center', opacity: fadeAnim, transform: [{ scale: scaleAnim }] }}>
        <View className={`${celebrate ? 'w-24 h-24' : 'w-20 h-20'} rounded-full bg-success items-center justify-center mb-4`}>
          <Text variant="h1" color="inverse">✓</Text>
        </View>
        <Text variant="h3">{t(ratedTitleKey(isDelivery, isFirstRide))}</Text>
        {celebrate && (
          <Pressable onPress={() => router.push('/profile/referral')} className="mt-3">
            <Text variant="bodySmall" color="accent">{t('ride.invite_friends')} →</Text>
          </Pressable>
        )}
        <Button
          title={t('ride.done', { defaultValue: 'Listo' })}
          size="lg"
          variant="outline"
          onPress={() => resetAll()}
          style={{ marginTop: 16 }}
        />
      </Animated.View>
    );
  }

  // TG-107: the way out sits under the list, always in view. Inside the list, the comment box
  // that opens after the stars pushed "Listo" below the bottom edge.
  const primaryAction = hasDriver && !reviewKept ? (
    <Button
      title={selectedRating ? t('ride.submit_review') : t('ride.done', { defaultValue: 'Listo' })}
      size="lg"
      fullWidth
      onPress={() => {
        if (selectedRating) { handleSubmitReview(); return; }
        // UX: when the user typed a comment or picked a tag without
        // choosing stars, the previous behavior silently discarded
        // that text via resetAll. A toast nudging them to add stars
        // preserves the work and converts un-submitted feedback
        // into submitted feedback.
        const hasPartialFeedback = comment.trim().length > 0 || selectedTags.length > 0;
        if (hasPartialFeedback) {
          triggerHaptic('warning');
          Toast.show({
            type: 'info',
            text1: t('ride.rating_required_title', { defaultValue: 'Elige una calificación' }),
            text2: t('ride.rating_required_body', { defaultValue: 'Tu comentario necesita estrellas para enviarse.' }),
            visibilityTime: 2800,
          });
          return;
        }
        resetAll();
      }}
      loading={submitting}
      disabled={hasSubmitted || submitting}
      accessibilityHint={
        selectedRating
          ? t('ride.submit_review_hint', { defaultValue: 'Enviar calificación al conductor' })
          : undefined
      }
    />
  ) : (
    <Button
      title={t('ride.done', { defaultValue: 'Listo' })}
      size="lg"
      fullWidth
      onPress={resetAll}
    />
  );

  // Skip rating — only once the rider chose stars. Before that "Listo" already leaves the
  // ride, and a second exit next to it read as just as important (TG-107). After it, skipping
  // would discard real feedback, so it asks first.
  const offersSkip = hasDriver && !reviewKept && !!selectedRating && !hasSubmitted;
  // With the keyboard up on Android the list gets what the actions leave. "Omitir" goes beside the
  // button, not under it: on a 640-point phone its 44 points were the ones "Dar propina" missed (TG-479).
  const actionsInOneLine = keyboard > 0 && offersSkip;
  const skipAction = offersSkip ? (
    <Pressable
      onPress={() => {
        Toast.show({
          type: 'info',
          text1: t('ride.skip_confirm_title', { defaultValue: '¿Saltar calificación?' }),
          text2: t('ride.skip_confirm_body', { defaultValue: 'Toca este aviso para descartarla.' }),
          visibilityTime: 3000,
          onPress: () => { resetAll(); Toast.hide(); },
        });
      }}
      style={{ minHeight: 44, minWidth: 44, paddingHorizontal: actionsInOneLine ? 12 : 0, justifyContent: 'center' }}
      accessibilityRole="button"
      accessibilityLabel={t('ride.skip_rating', { defaultValue: 'Omitir' })}
    >
      <Text variant="caption" color="tertiary" className="text-center">{t('ride.skip_rating', { defaultValue: 'Omitir' })}</Text>
    </Pressable>
  ) : null;

  const offersStars = hasDriver && !reviewKept && !selectedRating && starsBelow && keyboard === 0;

  return (
    <View
      style={{ flex: 1, paddingBottom: viewEnd }}
      // The screen leaves the home indicator to its content (TG-71), so the
      // actions end with that inset plus a margin and "Listo" is never cut.
      testID="ride-complete-content"
    >
    <View style={{ flex: 1 }}>
    <ScrollView
      ref={listRef}
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingTop: LIST_TOP_PADDING, paddingBottom: LIST_END_PADDING }}
      onScroll={event => { scrollOffset.current = event.nativeEvent.contentOffset.y; noteStars(); }}
      scrollEventThrottle={16}
      onScrollBeginDrag={() => { reveal.current = null; openingFare.current.touched = openingFare.current.shown = true; }}
      onTouchStart={() => { reveal.current = null; openingFare.current.touched = openingFare.current.shown = true; }}
      onLayout={event => {
        openingFare.current.viewport = listSize.current.viewport = event.nativeEvent.layout.height;
        revealOpeningFare();
        noteStars();
        if (!reveal.current) return;
        reveal.current.viewport = event.nativeEvent.layout.height;
        revealRating();
      }}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      onFocus={revealField}
      showsVerticalScrollIndicator={false}
      testID="ride-complete-scroll"
    >
    <View ref={listContentRef} testID="ride-complete-summary" style={{ alignItems: 'center' }} onLayout={event => { listSize.current.content = event.nativeEvent.layout.height; }}>
      {showTipConfetti && <ConfettiOverlay />}
      {/* Success icon — U3.1: larger for first ride */}
      <PopIn>
        <View className={`${celebrate ? 'w-24 h-24' : 'w-20 h-20'} rounded-full bg-success items-center justify-center mb-4`}>
          <Text variant="h1" color="inverse">✓</Text>
        </View>
      </PopIn>

      <Text variant="h3" className="mb-2">{t(completionTitleKey(isDelivery, isFirstRide))}</Text>
      {celebrate && (
        <Pressable onPress={() => router.push('/profile/referral')} className="mb-2">
          <Text variant="bodySmall" color="accent">{t('ride.invite_friends')} →</Text>
        </Pressable>
      )}

      {isDelivery && deliveryDetails && <DeliveryProofCard details={deliveryDetails} />}

      {/* Mini driver card */}
      {rideWithDriver?.driver_name && (
        <View className="w-full mb-4">
          <DriverCard
            driverName={rideWithDriver.driver_name}
            driverAvatarUrl={rideWithDriver.driver_avatar_url}
            driverRating={rideWithDriver.driver_rating}
            driverTotalRides={rideWithDriver.driver_total_rides}
            vehicleMake={rideWithDriver.vehicle_make}
            vehicleModel={rideWithDriver.vehicle_model}
            vehicleColor={rideWithDriver.vehicle_color}
            vehiclePlate={rideWithDriver.vehicle_plate}
            vehicleYear={rideWithDriver.vehicle_year}
            compact
            ridesText={t('ride.driver_rides_count', { count: rideWithDriver.driver_total_rides ?? 0 })}
            plateLabel={t('ride.plate_label')}
          />
        </View>
      )}

      {/* Fare */}
      <View
        testID="ride-complete-fare"
        style={{ alignItems: 'center' }}
        onLayout={event => {
          openingFare.current.bottom = event.nativeEvent.layout.y + event.nativeEvent.layout.height;
          revealOpeningFare();
        }}
      >
      {/* A company's shipment too: this is its price, not what the company was charged (TG-109). */}
      {(splitBreakdown || activeRide.is_split || isCompanyChargeUnknown(activeRide)) && (
        <Text variant="caption" color="secondary">
          {splitBreakdown ? t('ride.split_your_share') : t('ride.split_ride_total')}
        </Text>
      )}
      <Text variant="h2" color="accent" className="mb-2" accessibilityLabel={t('a11y.fare_amount', { ns: 'common', amount: fareDisplay })}>
        {fareDisplay}
      </Text>
      {splitBreakdown && (
        <Text variant="caption" color="secondary">
          {t('ride.split_ride_total')} {formatCUP(fareCup)}
        </Text>
      )}
      </View>
      {activeRide.actual_distance_m != null && (() => {
        // BUG-291: defensive display clamp. The legacy
        // calculate_ride_distance RPC could produce 1000s of km
        // when a single corrupt GPS sample slipped through. With
        // the SQL fixes (migration 00267) raw actual_distance_m is
        // still preserved for audit, but for display we cap at
        // estimated × 1.3 (or 100km absolute) so the rider never
        // sees "24,619.9 km · 6 min" on a 2 km trip.
        const HARD_CEILING_M = 100_000;
        const rawM = activeRide.actual_distance_m;
        const estM = activeRide.estimated_distance_m ?? 0;
        const capM = estM > 0
          ? Math.min(estM * 1.3, HARD_CEILING_M)
          : HARD_CEILING_M;
        const displayM = Math.min(rawM, capM);
        const km = (displayM / 1000).toFixed(1);
        const mins = Math.round((activeRide.actual_duration_s ?? 0) / 60);
        return (
          <View className="flex-row gap-4 mb-2" accessible={true} accessibilityLabel={`${t('a11y.stat_distance', { ns: 'common', value: `${km} km` })}, ${t('a11y.stat_duration', { ns: 'common', value: `${mins} min` })}`}>
            <Text variant="caption" color="secondary">
              {km} km
            </Text>
            <Text variant="caption" color="secondary">
              {mins} min
            </Text>
          </View>
        );
      })()}
      {/* TG-109: how the requester paid: what the server recorded, not that the cash changed hands. On a
          split ride it is their own part, like on the web; the card below says each person's. */}
      <RidePaymentLine ride={activeRide} splits={splitsRead ? splits : null} />
      {/* TG-36: what the price is made of and why, the same lines as the detail and the receipts. */}
      <View className="w-full mb-4">
        <FareLines fare={rideFareBreakdown(activeRide, fareRecord)} tricicoin={rideAmountsInTriciCoin(activeRide)} />
      </View>

      {/* Split breakdown */}
      {showSplitCard && splitBreakdown && (
        <Card variant="filled" padding="md" className="w-full mb-4">
          <View className="flex-row items-center mb-2">
            <Ionicons name="people" size={18} color={isDark ? darkColors.text.secondary : '#888888'} />
            <Text variant="bodySmall" className="ml-2 font-bold">
              {t('ride.split_fare', { defaultValue: 'Dividir tarifa' })}
            </Text>
          </View>

          {/* Your share: the requester's wallet can fall short too (00637) */}
          <View className="flex-row justify-between items-center py-1 border-b border-neutral-100 dark:border-cuban-dark-border">
            <View className="flex-row items-center gap-1 flex-1 mr-2">
              <Text variant="bodySmall">
                {t('ride.split_you', { defaultValue: 'Tú' })}
              </Text>
              {splitBreakdown.requester.status !== 'paid' && (
                <Text variant="caption" color="secondary">
                  {splitBreakdown.requester.status === 'cash'
                    ? t('ride.split_paid_cash', { defaultValue: 'En efectivo' })
                    : t('ride.split_partly_cash', { defaultValue: 'Parte en efectivo' })}
                </Text>
              )}
            </View>
            <View className="items-end">
              <Text variant="bodySmall" className="font-bold">
                {splitBreakdown.requester.status === 'cash'
                  ? formatCUP(splitBreakdown.requester.cashTrc)
                  : formatCUP(splitBreakdown.requester.walletTrc)}
              </Text>
              {splitBreakdown.requester.status === 'partly_cash' && (
                <Text variant="caption" color="secondary">
                  {t('ride.split_cash_extra', {
                    amount: formatCUP(splitBreakdown.requester.cashTrc),
                    defaultValue: '+ {{amount}} en efectivo',
                  })}
                </Text>
              )}
            </View>
          </View>

          {/* An invitee's split row only records the TriciCoin debit. */}
          {splitBreakdown.participants.map((part) => {
            const split = splitsById.get(part.id);
            return (
              <View key={part.id} className="flex-row justify-between items-center py-1 border-b border-neutral-100 dark:border-cuban-dark-border">
                <View className="flex-row items-center gap-1 flex-1 mr-2">
                  <Text variant="bodySmall" numberOfLines={1}>
                    {split?.user_name || formatPhoneForDisplay(split?.user_phone) || '...'}
                  </Text>
                  <Text variant="caption" color="secondary">
                    {t('ride.split_wallet_charge')}
                  </Text>
                </View>
                <View className="items-end">
                  <Text variant="bodySmall" className="font-bold">
                    {split?.amount_trc != null && formatCUP(split.amount_trc)}
                  </Text>
                </View>
              </View>
            );
          })}
        </Card>
      )}

      {/* Route summary */}
      <Card variant="outlined" padding="md" className="w-full mb-6">
        <RouteSummary
          pickupAddress={shownAddress(activeRide.pickup_address)}
          dropoffAddress={shownAddress(activeRide.dropoff_address)}
          pickupLabel={t('ride.pickup')}
          dropoffLabel={t('ride.dropoff')}
          waypoints={stops}
        />
      </Card>

      {/* Receipt + share actions.
           UX: these three buttons used to sit full-width between the route
           summary and the star rating — they pushed the rating way down
           the screen, sometimes below the fold on short viewports, and
           made the "ask" (rate the driver) feel secondary to admin tasks.
           Collapse them behind a compact expandable so rating gets the
           prime real estate it deserves; users who actually want a
           receipt are one tap away. */}
      <Pressable
        onPress={() => setReceiptActionsOpen((v) => !v)}
        className="w-full mb-3 flex-row items-center justify-between py-2 px-3 rounded-lg bg-neutral-100 dark:bg-cuban-dark-elev1"
        accessibilityRole="button"
        accessibilityState={{ expanded: receiptActionsOpen }}
      >
        <View className="flex-row items-center gap-2">
          <Ionicons name="receipt-outline" size={16} color={isDark ? darkColors.text.secondary : '#555555'} />
          <Text variant="bodySmall" color="secondary" className="font-semibold">
            {t('ride.receipt_and_share', { defaultValue: 'Recibo y compartir' })}
          </Text>
        </View>
        <Ionicons
          name={receiptActionsOpen ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={isDark ? darkColors.text.secondary : '#888888'}
        />
      </Pressable>

      {receiptActionsOpen && (
        <View className="w-full mb-4">
          {activeRide.share_token && (
            <Button
              title={t('ride.share_ride', { defaultValue: 'Compartir viaje' })}
              variant="outline"
              size="sm"
              fullWidth
              onPress={() => { if (activeRide.share_token) Share.share({ message: buildShareUrl(activeRide.share_token) }); }}
              className="mb-2"
            />
          )}
          <Button
            title={downloadingReceipt
              ? t('ride.downloading_receipt', { defaultValue: 'Generando recibo…' })
              : t('ride.download_receipt', { defaultValue: 'Descargar recibo' })}
            variant="outline"
            size="sm"
            fullWidth
            onPress={handleDownloadReceipt}
            loading={downloadingReceipt}
            disabled={downloadingReceipt}
            className="mb-2"
          />
          {!receiptEmailed ? (
            <Button
              title={t('ride.email_receipt', { defaultValue: 'Enviar recibo por email' })}
              variant="ghost"
              size="sm"
              fullWidth
              loading={sendingEmail}
              disabled={sendingEmail}
              onPress={handleEmailReceipt}
            />
          ) : (
            <View className="items-center" accessibilityLiveRegion="polite">
              <Text variant="bodySmall" className="text-success-dark">
                {'✓ '}{t('ride.receipt_emailed', { defaultValue: 'Recibo enviado a tu email' })}
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Rating + Tip */}
      {hasDriver ? (
        <>
          {reviewKept ? (
            <Text variant="bodySmall" color="secondary" className="text-center mb-6">
              {t('offline_banner.review_already', { ns: 'common' })}
            </Text>
          ) : (<>
          {/* U3.2: Stars with cascade fill animation */}
          <View
            className="flex-row gap-2 mb-2"
            accessibilityRole="radiogroup"
            accessibilityLabel={t('ride.rate_driver')}
            onLayout={event => {
              const { y, height } = event.nativeEvent.layout;
              starsTop.current = y;
              starsBottom.current = y + height;
              revealRating();
              noteStars();
            }}
          >
            {[1, 2, 3, 4, 5].map((star, index) => (
              <AnimatedStar
                key={star}
                filled={!!selectedRating && star <= selectedRating}
                label={t('ride.rate_stars', { count: star })}
                checked={selectedRating === star}
                onPress={() => {
                  reveal.current = selectedRating === null ? {} : null;
                  setSelectedRating(star);
                  triggerSelection();
                  triggerHaptic('light');
                }}
                delay={index * 80}
              />
            ))}
          </View>
          {/* UX: a personalized prompt gets a much warmer response than a
               generic "Califica al conductor". If we know the driver's name
               we use just the first word (to avoid long display names
               wrapping into the stars row); otherwise we fall back. */}
          <Text variant="caption" color="tertiary" className="mb-2">
            {rideWithDriver?.driver_name
              ? t(rideCopyKey('ride.rate_driver_named', isDelivery), {
                  name: rideWithDriver.driver_name.split(' ')[0],
                })
              : t(rideCopyKey('ride.rate_driver', isDelivery))}
          </Text>
          </>)}

          {/* "Omitir" moved under the main button, in the fixed actions (TG-107). */}
          <View className="mb-4" />

          {/* Tip section (alongside rating). Percentage chips compute the
               amount off the fare and a single primary CTA always
               carries the exact amount, so the rider sees what they're
               about to add before it's charged. The amounts are written in
               the ride's unit (formatRideAmount): TriciCoin on a ride paid in
               full with TriciCoin, CUP on a mixed, corporate or split one
               (Eduardo, 23/12). What is charged does not change. */}
          {takesTip && !tipSent && tipUnknown && (
            <View ref={tipNoticeRef} collapsable={false} className="w-full mb-4 items-center">
              <Text variant="bodySmall" className="text-center font-semibold">{t('ride.tip_unknown_title')}</Text>
              <Text variant="bodySmall" color="secondary" className="text-center mt-1" accessibilityLiveRegion="polite">
                {t(tipUnknown === 'checked' ? 'ride.tip_not_yet' : 'ride.tip_unknown')}
              </Text>
              <Button
                title={t('ride.tip_check')}
                variant="outline"
                size="md"
                fullWidth
                loading={sendingTip}
                disabled={sendingTip}
                onPress={() => { void runTip(() => checkTip(activeRide.id, tipKeeper()), 'checked'); }}
                className="mt-3"
              />
              {seeWallet}
            </View>
          )}
          {takesTip && !tipSent && !tipUnknown && (
            <View className="w-full mb-4" onLayout={() => { revealField(); revealOnIphone(); }}>
              <Text variant="bodySmall" color="secondary" className="text-center">
                {t('ride.tip_title')}
              </Text>
              <Text variant="caption" color="tertiary" className="text-center mb-3">
                {t('ride.tip_subtitle', { defaultValue: 'El 100% va para tu conductor' })}
              </Text>

              {showTipPctChips && (
                <View className="flex-row gap-2">
                  {TIP_PERCENT_OPTIONS.map((pct) => {
                    const amount = tipAmountForPercent(tipFareBase, pct);
                    const isSel = !customTipOpen && selectedTipAmount === amount;
                    return (
                      <Pressable
                        key={pct}
                        onPress={() => {
                          triggerSelection();
                          setCustomTipOpen(false);
                          setCustomTipValue('');
                          setSelectedTipAmount(amount);
                        }}
                        disabled={sendingTip}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSel }}
                        accessibilityLabel={`${pct}% · ${formatRideAmount(activeRide, amount)}`}
                        className={`flex-1 items-center py-3 rounded-2xl border ${isSel ? 'bg-primary-500 border-primary-500' : 'bg-neutral-100 dark:bg-cuban-dark-elev1 border-transparent dark:border-cuban-dark-border'}`}
                      >
                        <Text variant="body" className={`font-bold ${isSel ? 'text-white' : 'text-neutral-900 dark:text-white'}`}>
                          {pct}%
                        </Text>
                        <Text
                          variant="caption"
                          className={isSel ? 'text-white/90' : 'text-neutral-600 dark:text-neutral-400'}
                          style={{ fontVariant: ['tabular-nums'] }}
                        >
                          {formatRideAmount(activeRide, amount)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {/* "Otro monto" toggle — only when chips are shown; without a
                   fare the free field below is already visible. */}
              {showTipPctChips && (
                <Pressable
                  onPress={() => {
                    triggerHaptic('light');
                    setSelectedTipAmount(null);
                    setCustomTipValue('');
                    setCustomTipOpen((v) => !v);
                  }}
                  disabled={sendingTip}
                  className="flex-row items-center justify-center gap-1 mt-2 py-2"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: customTipOpen }}
                  accessibilityLabel={t('ride.tip_custom', { defaultValue: 'Otra cantidad' })}
                >
                  <Ionicons name={customTipOpen ? 'chevron-up' : 'add'} size={14} color={isDark ? darkColors.text.secondary : '#888888'} />
                  <Text variant="bodySmall" color="secondary">
                    {t('ride.tip_custom', { defaultValue: 'Otra cantidad' })}
                  </Text>
                </Pressable>
              )}

              {/* Free-amount field with a live formatted preview. */}
              {(customTipOpen || !showTipPctChips) && (
                <View className={showTipPctChips ? 'mt-1' : 'mt-3'}>
                  <Input
                    placeholder={rideAmountsInTriciCoin(activeRide)
                      ? t('ride.tip_custom_placeholder', { defaultValue: 'Escribe un monto en TriciCoin' })
                      : t('ride.tip_custom_placeholder_cup', { defaultValue: 'Escribe un monto en CUP' })}
                    value={customTipValue}
                    onChangeText={(v) => setCustomTipValue(v.replace(/[^0-9]/g, ''))}
                    keyboardType="number-pad"
                    className="mb-0"
                  />
                  {tipCustomAmount > 0 && (
                    <Text
                      variant="caption"
                      color="tertiary"
                      className="text-center mt-1"
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {t('ride.tip_preview', { defaultValue: '= {{amount}}', amount: formatRideAmount(activeRide, tipCustomAmount) })}
                    </Text>
                  )}
                </View>
              )}

              {/* Single primary CTA — always carries the exact amount. */}
              {tipConfirmAmount > 0 && (
                <View ref={tipButtonRef} collapsable={false}>
                  <Button
                    title={`${t('ride.tip_confirm', { defaultValue: 'Dar propina' })} · ${formatRideAmount(activeRide, tipConfirmAmount)}`}
                    variant="primary"
                    size="md"
                    fullWidth
                    loading={sendingTip}
                    disabled={sendingTip || !tipConfirmValid}
                    onPress={() => { triggerHaptic('medium'); handleTip(tipConfirmAmount); }}
                    className="mt-3"
                  />
                </View>
              )}
              {tipNote && (
                <View ref={tipNoticeRef} collapsable={false}>
                  {/* The inks of an error in Input: the red of `error` is 3.8:1 here. */}
                  <Text variant="bodySmall" className="text-center mt-2" style={{ color: isDark ? '#FCA5A5' : colors.error.dark }} accessibilityLiveRegion="polite">
                    {t(tipNote === 'again' ? 'ride.tip_again' : 'ride.tip_no_storage')}
                  </Text>
                  {tipNote === 'again' && seeWallet}
                </View>
              )}
            </View>
          )}
          {/* U3.3: Tip thank-you animated badge */}
          {tipSent && (
            <Animated.View style={{ transform: [{ scale: tipScaleAnim }] }} className="w-full mb-4 items-center" accessibilityLiveRegion="polite">
              <View className="px-4 py-2 rounded-full bg-success/10 flex-row items-center gap-2">
                <Ionicons name="checkmark-circle" size={18} color="#16a34a" />
                <Text variant="bodySmall" className="text-success-dark font-semibold">{t('ride.thanks_tip')}</Text>
              </View>
            </Animated.View>
          )}

          {/* Tag chips */}
          {categorizedRatingsEnabled && selectedRating && !reviewKept && (
            <View className="w-full mb-4">
              <Text variant="bodySmall" color="secondary" className="mb-2">
                {/* The question goes with the tags below: with a low rating they are what went wrong. */}
                {t(selectedRating >= 4 ? 'ride.rating_tags_title' : 'ride.rating_tags_title_low')}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {visibleTagOptions.map((tag) => {
                  const isSelected = selectedTags.includes(tag);
                  return (
                    <Pressable
                      key={tag}
                      onPress={() => {
                        setSelectedTags((prev) =>
                          isSelected ? prev.filter((t) => t !== tag) : [...prev, tag],
                        );
                        triggerSelection();
                        triggerHaptic('light');
                      }}
                      className={`px-3 py-1.5 rounded-full border ${
                        isSelected
                          ? 'bg-primary-500/10 border-primary-500'
                          : 'bg-neutral-100 dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
                      }`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: isSelected }}
                      aria-checked={isSelected}
                      accessibilityLabel={t(`ride.tag_${tag}`)}
                    >
                      <Text
                        variant="bodySmall"
                        color={isSelected ? 'accent' : 'secondary'}
                      >
                        {t(`ride.tag_${tag}`)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {selectedRating && !reviewKept && (
            <View
              className="w-full"
              testID="rating-comment"
              onLayout={event => {
                if (!reveal.current) return;
                const { y, height } = event.nativeEvent.layout;
                reveal.current.bottom = y + height;
                revealRating();
              }}
            >
              <Input
                onFocus={() => { reveal.current = null; }}
                placeholder={t('ride.your_comment')}
                value={comment}
                onChangeText={setComment}
                multiline
                numberOfLines={3}
                maxLength={500}
                style={{ minHeight: 80 }}
              />
              <Text variant="caption" color="tertiary" className="text-right mt-1">
                {comment.length}/500
              </Text>
            </View>
          )}
        </>
      ) : null}
    </View>
    </ScrollView>
    {offersStars && (
      <Pressable
        testID="ride-complete-stars-below"
        onPress={() => { triggerHaptic('light'); showStars(); }}
        onLayout={event => {
          // With large text the total was brought right over the end of the list, which this covers.
          const fare = openingFare.current;
          fare.cue = event.nativeEvent.layout.height;
          if (fare.touched) return;
          fare.shown = false;
          revealOpeningFare();
        }}
        accessibilityRole="button"
        className="bg-cuban-paper dark:bg-cuban-dark-paper"
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, minHeight: 44, paddingTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
      >
        <Ionicons name="star-outline" size={18} color={tokens.ink.primary} />
        <Text variant="bodySmall" style={{ color: tokens.ink.primary, fontWeight: '600', flexShrink: 1, textAlign: 'center' }}>
          {t(rideCopyKey('ride.rate_driver', isDelivery))}
        </Text>
        <Ionicons name="chevron-down" size={18} color={tokens.ink.primary} />
      </Pressable>
    )}
    </View>
    <View
      style={actionsInOneLine ? { paddingTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8 } : { paddingTop: 12 }}
      testID="ride-complete-actions"
    >
      {/* Always in a View: the button is not remounted when the keyboard opens. */}
      <View style={actionsInOneLine ? { flex: 1 } : undefined}>{primaryAction}</View>
      {skipAction}
    </View>
    </View>
  );
}
