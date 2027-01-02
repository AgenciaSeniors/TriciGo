/**
 * HomeBottomSheet v3 — Cuban Modern edition (post PR #235).
 *
 * Mantiene la estructura v2: 3 estados (OFFLINE / ONLINE IDLE / ON-BREAK)
 * + banners (ineligible, selfie, autoNav, fatigue) + storytelling hero
 * earnings + smart suggestion + footer (Pausar/Desconectar).
 *
 * Cambios visuales:
 *  - Paleta midnightEmber → cubanLight/cubanDark dinámica (useColorScheme)
 *  - CTA "Conectarme" → LinearGradient orange→warm-gold + GLOW_CTA halo +
 *    spring scale + Inter_800ExtraBold 18pt
 *  - Hero earnings card → 3 capas LinearGradient (base + orange-glow radial
 *    + content) con monto Inter_800ExtraBold 36pt tabular-nums
 *  - Status pill → alpha bg semántico + dot pulsing
 *  - Suggestion card → palette.bg.elev1 con accent border warm
 *  - Banners → bg alpha de su estado + Inter typography
 *  - Footer Pausar/Desconectar → pills discretas Cuban
 *  - Greeting → mismo storytelling (sentence-case + nombre + recap ayer)
 *
 * Lógica intacta: todos los snap points, callbacks, haptics, accessibility,
 * desktop sidebar fallback, useEffect del status dot pulse.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Pressable,
  Animated,
  AppState,
  Dimensions,
  Image,
  type LayoutChangeEvent,
  Platform,
  StyleSheet,
  useWindowDimensions,
  useColorScheme,
  type GestureResponderEvent,
} from 'react-native';
import { PlainText as RNText } from '@tricigo/ui/PlainText';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';
import { SheetTopReporter } from './SheetTopReporter';
import { Ionicons } from '@expo/vector-icons';
import { cubanLight, cubanDark, colors } from '@tricigo/theme';
import { formatCUP, triggerHaptic, type HomeSheetPlace } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { router } from 'expo-router';
import { DeliveryModeSwitch } from '@/components/DeliveryModeSwitch';
import type { DeliveryMode } from '@/hooks/useDeliveryMode';
import type { VehicleType } from '@tricigo/types';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { TripNotice } from '@/components/trip/TripNotice';
import { workVehicle } from '@/utils/offerVehicle';
import { balanceNumber, commonAmountSize } from '@/utils/fitAmounts';
import { firstHomeNotice, type HomeNoticeKey } from '@/utils/homeNotice';
import {
  HOME_CONNECTION_LINE,
  HOME_SUMMARY_LINES,
  homeAutoNavLayout,
  HOME_ACTION,
  homeActionsStacked,
  homeFooterHeight,
  homeSheetHeightAt,
  homeSheetMustShow,
  homeGreetingGivesWay,
  homeSheetSnapPoints,
  homeSummaryHeight,
  homeSummaryHasTrips,
  homeSummaryVariant,
  homeTodayUnread,
  type HomeAutoNavLayout,
  type HomeSummaryVariant,
} from '@/utils/homeSheet';
import type BottomSheetLib from '@gorhom/bottom-sheet';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

// ─── Constants ────────────────────────────────────────────────────────────────

const TABULAR: { fontVariant: ('tabular-nums')[] } = { fontVariant: ['tabular-nums'] };

// Semantic colors (Cuban-agnostic — same in light + dark)
const STATE_SUCCESS = '#22C55E';
const STATE_WARNING = '#F59E0B';
/** The grey of the header's dot off shift. */
const STATE_OFFLINE = '#737373';
const STATE_DANGER = '#EF4444';
const STATE_INFO = '#3B82F6';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface NearestHotspot {
  lat: number;
  lng: number;
  distance: number;
  liveCount: number;
  source?: 'live' | 'popular';
}

export interface HomeBottomSheetProps {
  // ── State ──
  isOnline: boolean;
  isOnBreak: boolean;
  isIneligible: boolean;
  toggling: boolean;
  togglingBreak: boolean;
  needsSelfieCheck: boolean;
  isSelfieProcessing: boolean;
  selfieLoading: boolean;
  /** OS notification permission is not granted — no ride offer can arrive. */
  notificationsBlocked: boolean;
  /**
   * TG-77: on shift but the server has no position for this driver, so
   * dispatch cannot offer him anything. 'retrying' while a new attempt runs.
   */
  locationMissing?: 'missing' | 'retrying' | null;
  /** What is left of a trip or an offer (TG-113): a close without an answer, an accept that failed. Before the banners. */
  tripFeedback?: React.ReactNode;

  // ── Data ──
  /** null until today's rides are read; `amount` null when it could not be read. Neither is 0 CUP. */
  todayEarnings: { amount: number | null; trips: number | null } | null;
  yesterdayEarnings: { amount: number | null; trips: number } | null;
  /** Read today's rides again (offered while the day's amount could not be read). */
  onRetryEarnings?: () => void;
  userName?: string;

  // ── Auto-nav ──
  navCountdown: number | null;
  nearestHotZone: { lat: number; lng: number; distance: number } | null;

  // ── Smart suggestion ──
  nearestHotspot: NearestHotspot | null;

  // ── Fatigue ──
  fatigueLevel: 'none' | 'soft' | 'firm';
  sessionHours: number;

  // ── Drivers WhatsApp group ──
  /** Invite link (falsy = feature off / dismissed → banner hidden). */
  whatsappGroupUrl?: string | null;

  // ── E-mail confirmation ──
  /** The driver's unconfirmed address (null = nothing to confirm, or snoozed). */
  emailNotice?: { email: string; linkSent: boolean; resending: boolean } | null;

  // ── Taken offline by the system ──
  /** "HH:mm" of a drop by the system the driver has not closed (lib/systemDropNotice), or null. */
  systemDropTime?: string | null;
  /** "HH:mm" when the pause of offers after cancelling a ride ends (00726), or null. */
  offerPauseTime?: string | null;

  // ── Rides or deliveries (TG-4) ──
  /** null: not known yet, or the server does not have the mode. Nothing is shown. */
  deliveryMode?: DeliveryMode | null;
  deliveryModeSaving?: boolean;
  onSetDeliveriesOnly?: (on: boolean) => void;
  // ── The vehicle he works with (00745) ──
  /** "Moto · P481516" ("Sin chapa" without a plate); null while unknown or with none chosen. */
  workVehicleLabel?: string | null;
  workVehicleType?: VehicleType;

  // ── The day's numbers (TG-110 point 2) ──
  /** The TriciCoin balance (tricicoin wallet); null while it is not read. */
  credit?: number | null;
  /** The last read of the balance failed: `credit` is the last one known, and the card says so. */
  creditStale?: boolean;
  /** What the ride just closed paid (utils/lastRideEarning); null without a reliable figure. */
  lastRideEarning?: number | null;

  // ── Sheet geometry (TG-110 point 1, utils/homeSheet) ──
  /** Where the sheet stops at the top: the safe-area top plus the floating header. */
  topInset?: number;
  /** The screen's height above the tab bar (window height while unknown). */
  containerHeight?: number;
  /** The sheet's height changed (snap or content): for the camera and the recenter button. */
  onSheetHeight?: (height: number) => void;
  /** m3 round 2 B4: the lowest snap's height, for the map's right column (utils/homeSheet homeMapControlsLayout). */
  onLowestHeight?: (height: number) => void;
  /** Where the sheet is over the map, on mount and each time it moves, for the Mapbox logo and the "i" (TG-8). */
  onSheetCover?: (cover: HomeSheetPlace) => void;
  /** The notice the sheet shows (utils/homeNotice), or null: the auto-navigation countdown runs only while it is 'autoNav'. */
  onNoticeShown?: (key: HomeNoticeKey | null) => void;
  /** For tests: the sheet's ref. */
  sheetRef?: React.RefObject<BottomSheetLib | null>;

  // ── Callbacks ──
  onToggleOnline: () => void;
  onToggleBreak: () => void;
  onSubmitSelfie: () => void;
  onCancelAutoNav: () => void;
  onGoToSuggestion: (lat: number, lng: number) => void;
  /** Deep-link to system Settings — the only way back after an OS denial. */
  onOpenNotificationSettings: () => void;
  /** Ask for the position again (TG-77). */
  onRetryLocation?: () => void;
  /** Open the drivers WhatsApp group invite link. */
  onJoinWhatsapp?: () => void;
  /** Dismiss the WhatsApp group banner (persisted by the parent). */
  onDismissWhatsapp?: () => void;
  /** Close the taken-offline notice until the next drop. */
  onDismissSystemDrop?: () => void;
  /** Send a new confirmation link to the unconfirmed address. */
  onResendEmailLink?: () => void;
  /** "Ahora no": hide the e-mail banner for a while (persisted by the parent). */
  onDismissEmailNotice?: () => void;
  /** Open "Mis vehículos" to choose another vehicle (offered only while offline). */
  onChangeVehicle?: () => void;

  // ── Animations ──
  ctaScaleAnim: Animated.Value;
  onCtaPressIn: (event: GestureResponderEvent) => void;
  onCtaPressOut: (event: GestureResponderEvent) => void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getTimeOfDayKey(): 'morning' | 'afternoon' | 'evening' {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 19) return 'afternoon';
  return 'evening';
}

function compareEarnings(today: number | null, yesterday: number | null): {
  delta: number | null;
  symbol: '↑' | '↓' | '→' | null;
  color: 'success' | 'warning' | 'neutral' | null;
} {
  if (today == null || yesterday == null || yesterday <= 0) return { delta: null, symbol: null, color: null };
  const ratio = today / yesterday;
  const pct = Math.round((ratio - 1) * 100);
  if (Math.abs(pct) < 3) return { delta: 0, symbol: '→', color: 'neutral' };
  if (pct > 0) return { delta: pct, symbol: '↑', color: 'success' };
  return { delta: pct, symbol: '↓', color: 'warning' };
}

// ─── Component ────────────────────────────────────────────────────────────────

export function HomeBottomSheet(props: HomeBottomSheetProps) {
  const { t } = useTranslation('driver');
  const { isDesktop } = useResponsive();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;

  // ── Heights (TG-110 point 1, utils/homeSheet) ──
  const [peekH, setPeekH] = useState(0);
  // TG-110 m2 B5 / m3 B4: the summary as laid out (0 until measured; then the variant's declared height).
  const [summaryH, setSummaryH] = useState(0);
  const [footerH, setFooterH] = useState(0);
  const [index, setIndex] = useState(0);
  const containerH = props.containerHeight ?? Dimensions.get('window').height;
  const topInset = props.topInset ?? 0;
  // TG-110 m3 B4: the one sizing rule (utils/homeSheet). The lowest snap always holds the handle,
  // the day's numbers and the action: the compact summary (and one row of actions on a break) where
  // the full one would push into the map reserve, and past that the map gives way.
  const reachableForSize = useOnlineStatus();
  const { width: windowW, fontScale } = useWindowDimensions();
  const text = { windowW, fontScale };
  const withLastRide = props.lastRideEarning != null;
  const compare = props.isOnline ? compareEarnings(props.todayEarnings?.amount ?? null, props.yesterdayEarnings?.amount ?? null) : null;
  const withComparison = compare?.symbol != null;
  const unread = homeTodayUnread(props.todayEarnings);
  const summaryVariant: HomeSummaryVariant = isDesktop ? 'full' : homeSummaryVariant({
    containerH, topInset, isOnline: props.isOnline, isOnBreak: props.isOnBreak, reachable: reachableForSize, withLastRide, withComparison, unread, text,
  });
  const summaryShownH = summaryH || homeSummaryHeight(summaryVariant, withLastRide, withComparison, unread);
  // The measures arrive one by one while the sheet opens, and with large text they are not the declared
  // heights (Android grows it less the bigger it is). Until the content and the footer are both known the
  // lowest height keeps the declared ones, so it changes once: a change more can leave the sheet below
  // the screen (reanimated 4.3.0, see homeActionsStacked).
  const measured = peekH > 0 && footerH > 0;
  const mustShowH = homeSheetMustShow({
    summaryH: measured ? summaryShownH : homeSummaryHeight(summaryVariant, withLastRide, withComparison, unread),
    footerH: measured ? footerH : homeFooterHeight({
      isOnline: props.isOnline, isOnBreak: props.isOnBreak, reachable: reachableForSize, compact: summaryVariant === 'compact', text,
    }),
  });
  const points = useMemo(
    () => homeSheetSnapPoints({ containerH, topInset, peekH, footerH, mustShowH }),
    [containerH, topInset, peekH, footerH, mustShowH],
  );
  const onPeekLayout = useCallback((e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    // The content's own top padding (8) sits above it in the sheet.
    setPeekH(Math.ceil(y + height + 8));
  }, []);
  // The pinned footer as DraggableSheet measures it (its 8 above and 8 below included; no safe area
  // here): the same measurement the trip sheet reads (onFooterHeight, TG-160), one rule for both.
  const onFooterHeight = useCallback((height: number) => {
    setFooterH(Math.ceil(height));
  }, []);
  // TG-110 m2 B5: what the auto-navigation countdown must leave room for, measured (0: unknown).
  const [actionH, setActionH] = useState(0);
  const [countdownH, setCountdownH] = useState({ full: 0, compact: 0 });
  const onSummaryLayout = useCallback((e: LayoutChangeEvent) => {
    setSummaryH(Math.ceil(e.nativeEvent.layout.height));
  }, []);
  const onActionLayout = useCallback((e: LayoutChangeEvent) => {
    setActionH(Math.ceil(e.nativeEvent.layout.height));
  }, []);
  const onCountdownLayout = useCallback((variant: 'full' | 'compact', e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height);
    setCountdownH((c) => (c[variant] === h ? c : { ...c, [variant]: h }));
  }, []);


  const { onSheetCover } = props;
  // The desktop sidebar covers nothing at the bottom of the map.
  useEffect(() => {
    if (isDesktop) onSheetCover?.({ px: 0 });
  }, [isDesktop, onSheetCover]);
  const { onSheetHeight } = props;
  useEffect(() => {
    onSheetHeight?.(homeSheetHeightAt(points, index));
  }, [onSheetHeight, points, index]);
  const { onLowestHeight } = props;
  const lowestH = points[0] ?? 0;
  useEffect(() => {
    onLowestHeight?.(lowestH);
  }, [onLowestHeight, lowestH]);

  // reanimated 4.3.0 can leave a settled sheet below the screen after the app was in the
  // background (CLAUDE.md, TG-96; fixed natively in 4.3.3): it drops a settled value after 2 s with
  // the JS thread paused, and the next render puts the sheet back at its first position. Asking
  // gorhom for the same index again does nothing (TG-110 B5: animateToPosition returns when the
  // target equals animatedPosition, which still holds the old value). So after 2 s or more away
  // the sheet is mounted again, at the index the driver left it, with fresh animated values.
  const internalRef = useRef<BottomSheetLib | null>(null);
  const sheetRef = props.sheetRef ?? internalRef;
  const indexRef = useRef(0);
  indexRef.current = index;
  const onlineRef = useRef(props.isOnline);
  onlineRef.current = props.isOnline;
  const [mount, setMount] = useState({ revision: 0, index: 0, online: props.isOnline });
  // The sheet remounts at its lowest height when the driver goes online or offline (the key below).
  // TG-110 B5 (round 2): the shift change also spends the index kept for a foreground restore, so a
  // later flip back to that shift does not reopen the sheet where it was before the change.
  useEffect(() => {
    setIndex(0);
    setMount((m) => (m.index === 0 && m.online === props.isOnline ? m : { ...m, index: 0, online: props.isOnline }));
  }, [props.isOnline]);
  useEffect(() => {
    if (isDesktop) return;
    let leftAt: number | null = null;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        if (leftAt === null) leftAt = Date.now();
        return;
      }
      const away = leftAt === null ? 0 : Math.abs(Date.now() - leftAt);
      leftAt = null;
      if (away < 2000) return;
      setMount((m) => ({ revision: m.revision + 1, index: Math.max(0, indexRef.current), online: onlineRef.current }));
    });
    return () => sub.remove();
  }, [isDesktop]);
  // TG-110 m2 R1: "Activar precisión" waits on a system dialog, which can outlive the sheet's
  // remount above. The request lives here, in the part that is never remounted: a late "yes" still
  // retries the location once, only on the shift it was asked on, and a remounted sheet does not
  // open a second dialog while the first is up.
  const shiftRef = useRef({ revision: 0, online: props.isOnline });
  if (shiftRef.current.online !== props.isOnline) {
    shiftRef.current = { revision: shiftRef.current.revision + 1, online: props.isOnline };
  }
  const retryLocationRef = useRef(props.onRetryLocation);
  retryLocationRef.current = props.onRetryLocation;
  const accuracyInFlight = useRef(false);
  const [accuracyEnabling, setAccuracyEnabling] = useState(false);
  const accuracy = useMemo<AccuracyRequest>(() => ({
    async enable() {
      if (accuracyInFlight.current) return false;
      accuracyInFlight.current = true;
      setAccuracyEnabling(true);
      const asked = shiftRef.current.revision;
      try {
        await Location.enableNetworkProviderAsync();
        if (shiftRef.current.revision === asked && shiftRef.current.online) retryLocationRef.current?.();
        return true;
      } catch {
        // The driver can dismiss the system dialog and keep using GPS.
        return false;
      } finally {
        accuracyInFlight.current = false;
        setAccuracyEnabling(false);
      }
    },
  }), []);

  // The online⇄offline flip opens the sheet at its lowest height; a remount keeps its index.
  const initialIndex = mount.online === props.isOnline ? Math.min(mount.index, points.length - 1) : 0;

  // The notice the sheet shows, so the footer can pin the auto-navigation one (B6).
  const [shownNotice, setShownNotice] = useState<HomeNoticeKey | null>(null);
  const { onNoticeShown } = props;
  // m2 B5: the countdown takes the footer only where the day's numbers still fit above the map
  // reserve (utils/homeSheet). Where nothing fits it is suspended: the host is told no notice is
  // shown, so its countdown never runs and the navigation app never opens. No sheet on a desktop.
  const autoNavLayout: HomeAutoNavLayout = isDesktop
    ? 'full'
    : homeAutoNavLayout({ containerH, topInset, summaryH: summaryShownH, actionH, fullH: countdownH.full, compactH: countdownH.compact });
  // m3 B6: suspended, the countdown is not a candidate for the one notice at all (SheetContent):
  // the next notice in the order shows, and the host never hears 'autoNav', so nothing counts.
  const autoNavSuspended = autoNavLayout === 'suspended';
  const autoNavPinned = shownNotice === 'autoNav' && !autoNavSuspended;
  useEffect(() => {
    onNoticeShown?.(shownNotice);
  }, [onNoticeShown, shownNotice]);

  const content = (
    <SheetContent
      {...props}
      accuracy={accuracy}
      accuracyEnabling={accuracyEnabling}
      autoNavSuspended={autoNavSuspended}
      summaryVariant={summaryVariant}
      greetingGivesWay={homeGreetingGivesWay({ containerH, topInset })}
      onNoticeShown={setShownNotice}
      t={t}
      palette={palette}
      isDark={isDark}
      onPeekLayout={onPeekLayout}
      onSummaryLayout={onSummaryLayout}
    />
  );
  const action = (
    <SheetAction
      {...props}
      t={t}
      palette={palette}
      isDark={isDark}
      autoNavPinned={autoNavPinned}
      autoNavCompact={autoNavLayout === 'compact'}
      summaryVariant={summaryVariant}
      onActionLayout={onActionLayout}
      onCountdownLayout={onCountdownLayout}
    />
  );

  if (isDesktop) {
    return (
      <View
        style={[
          styles.desktopSidebar,
          {
            backgroundColor: palette.bg.elev1,
            borderLeftColor: palette.line,
            borderLeftWidth: 1,
          },
        ]}
      >
        <View style={styles.desktopSidebarInner}>
          {content}
          <View style={{ marginTop: 16 }}>{action}</View>
        </View>
      </View>
    );
  }

  return (
    <DraggableSheet
      // Remount on the online⇄offline flip so the sheet opens again at its lowest height, where
      // the day's numbers, the state and the pinned action are all in view.
      key={`${props.isOnline ? 'sheet-online' : 'sheet-offline'}-${mount.revision}`}
      sheetRef={sheetRef}
      snapPoints={points}
      initialIndex={initialIndex}
      // TG-110 B3: no snap point of gorhom's own, so the index it reports is an index of `points`.
      enableDynamicSizing={false}
      onChange={setIndex}
      topInset={topInset}
      theme={isDark ? 'dark' : 'light'}
      scrollable
      onFooterHeight={onFooterHeight}
      footer={action}
      // The web panel is as tall as its content: it stops where the sheet of a phone does.
      style={Platform.OS === 'web' ? { maxHeight: points[1] } : undefined}
      onWebHeight={(px) => onSheetCover?.({ px })}
    >
      {Platform.OS !== 'web' && onSheetCover && (
        <SheetTopReporter topInset={topInset} onTop={(top) => onSheetCover({ top: Math.round(top) })} />
      )}
      <View style={{ backgroundColor: palette.bg.paper, flex: 1, paddingHorizontal: 16, paddingTop: 4 }}>
        {content}
      </View>
    </DraggableSheet>
  );
}

// ─── Inner content ─────────────────────────────────────────────────────────────

// Structural type so cubanLight and cubanDark both fit (their literal hex
// types differ — using `typeof cubanLight` would fail for cubanDark).
type Palette = {
  bg: { paper: string; elev1: string; elev2: string };
  ink: { primary: string; secondary: string; subtle: string };
  accent: { orange: string; orangeGlow: string; warm: string; dusk: string };
  line: string;
  shadow: { card: string; hero: string };
};

interface AccuracyRequest {
  /** Shows the system dialog; true when the driver accepted it. Retries the location itself. */
  enable: () => Promise<boolean>;
}

interface SheetContentProps extends HomeBottomSheetProps {
  t: (key: string, opts?: Record<string, unknown>) => string;
  palette: Palette;
  isDark: boolean;
  /** The part shown when the sheet opens was laid out (its bottom edge, in the content). */
  onPeekLayout?: (e: LayoutChangeEvent) => void;
  /** The auto-navigation notice is the one chosen: it sits in the pinned footer (TG-110 B6). */
  autoNavPinned?: boolean;
  /** m2 B5: the one-row countdown, for a screen where the full banner would hide the summary. */
  autoNavCompact?: boolean;
  /** m3 B6: no room for the countdown: it is left out of the choice of the one notice. */
  autoNavSuspended?: boolean;
  /** On a small phone: with a notice there is no greeting. */
  greetingGivesWay?: boolean;
  /** m3 B4: the compact summary, and on a break the two actions in one row, on a small phone. */
  summaryVariant?: HomeSummaryVariant;
  /** m2 R1: the "turn on accuracy" request, held by the part of the sheet that never remounts. */
  accuracy?: AccuracyRequest;
  accuracyEnabling?: boolean;
  /** The day's numbers were laid out (their height). */
  onSummaryLayout?: (e: LayoutChangeEvent) => void;
  /** The state's action, without the countdown, was laid out. */
  onActionLayout?: (e: LayoutChangeEvent) => void;
  /** The countdown, in the variant shown, was laid out. */
  onCountdownLayout?: (variant: 'full' | 'compact', e: LayoutChangeEvent) => void;
}

function SheetContent({
  isOnline,
  isOnBreak,
  isIneligible,
  toggling,
  togglingBreak,
  needsSelfieCheck,
  isSelfieProcessing,
  selfieLoading,
  notificationsBlocked,
  locationMissing,
  tripFeedback,
  todayEarnings,
  yesterdayEarnings,
  onRetryEarnings,
  userName,
  navCountdown,
  nearestHotZone,
  nearestHotspot,
  fatigueLevel,
  sessionHours,
  whatsappGroupUrl,
  emailNotice,
  systemDropTime,
  workVehicleLabel,
  workVehicleType,
  onChangeVehicle,
  offerPauseTime,
  deliveryMode,
  deliveryModeSaving,
  onSetDeliveriesOnly,
  onToggleOnline,
  onToggleBreak,
  onSubmitSelfie,
  onCancelAutoNav,
  onGoToSuggestion,
  onOpenNotificationSettings,
  onRetryLocation,
  onJoinWhatsapp,
  onDismissWhatsapp,
  onDismissSystemDrop,
  onResendEmailLink,
  onDismissEmailNotice,
  credit,
  creditStale,
  lastRideEarning,
  onPeekLayout,
  onSummaryLayout,
  accuracy,
  accuracyEnabling,
  autoNavSuspended,
  greetingGivesWay,
  summaryVariant,
  onNoticeShown,
  t,
  palette,
  isDark,
}: SheetContentProps) {
  const CARD_SHADOW = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.3 : 0.04,
    shadowRadius: 6,
    elevation: 2,
  };

  const reachable = useOnlineStatus();

  // ── Status dot pulse ──
  const statusDotPulse = useRef(new Animated.Value(0.6)).current;
  const still = useMotionLevel() === 'basic';
  React.useEffect(() => {
    if (isOnline && !isOnBreak && reachable && !still) {
      Motion.loop(
        Animated.sequence([
          Motion.timing(statusDotPulse, { toValue: 1, duration: 800, useNativeDriver: true }),
          Motion.timing(statusDotPulse, { toValue: 0.6, duration: 800, useNativeDriver: true }),
        ]),
      ).start();
    } else {
      statusDotPulse.stopAnimation();
      statusDotPulse.setValue(1);
    }
  }, [isOnline, isOnBreak, statusDotPulse, reachable, still]);

  // ── Notices: one at a time (TG-110). Each is built here as before, and the sheet shows only
  // the first of HOME_NOTICE_ORDER that is on (utils/homeNotice).
  const notice = firstHomeNotice<React.ReactNode>({
      /* Off shift without connection: "Conectarme" is off and the line under it says why (TG-113,
          SheetAction). That line is the notice; nothing shows here beside it (B8). */
    connection: !isOnline && !reachable && <React.Fragment />,
      /* While offline this is the reason "Conectarme", right below, is off. */
    ineligible: isIneligible && (
        <Banner
          variant="danger"
          icon="warning-outline"
          message={t('home.ineligible_banner')}
          // Support, not a recharge: only an admin puts and takes away this mark (00833), and nothing here
          // says why, so the text gives no reason (TG-120).
          actionLabel={t('home.ineligible_support')}
          onActionPress={() => router.push('/profile/help')}
          palette={palette}
        />
      ),
      /* Next on purpose: with notifications off, no ride offer can reach
          this driver at all, so every other banner is secondary. Shown while
          offline too — it is the thing to fix BEFORE starting a shift. */
    notifications: notificationsBlocked && (
        <Banner
          variant="danger"
          icon="notifications-off-outline"
          message={t('home.notifications_blocked_title', {
            defaultValue: 'No vas a recibir avisos de viaje',
          })}
          subtitle={t('home.notifications_blocked_subtitle', {
            defaultValue: 'Las notificaciones de TriciGo están desactivadas en tu teléfono.',
          })}
          actionLabel={t('home.notifications_blocked_action', {
            defaultValue: 'Abrir Ajustes',
          })}
          onActionPress={onOpenNotificationSettings}
          palette={palette}
        />
      ),
      /* TG-77: "En línea" without a position on the server is a driver
          dispatch cannot see. Never leave that silent. */
    location: isOnline && !!locationMissing && (
        <Banner
          variant="danger"
          icon="location-outline"
          message={t('home.location_unavailable_title', {
            defaultValue: 'No vas a recibir viajes',
          })}
          subtitle={t('home.location_unavailable_subtitle', {
            defaultValue:
              'Todavía no tenemos tu ubicación. Revisa que el GPS esté activado y que TriciGo tenga permiso de ubicación.',
          })}
          actionLabel={
            locationMissing === 'retrying'
              ? t('home.location_retrying', { defaultValue: 'Buscando tu ubicación…' })
              : t('home.location_unavailable_action', { defaultValue: 'Reintentar' })
          }
          actionDisabled={locationMissing === 'retrying'}
          onActionPress={onRetryLocation}
          palette={palette}
        >
          {Platform.OS === 'android' && (
            <LocationAccuracyAction accuracy={accuracy} enabling={!!accuracyEnabling} palette={palette} />
          )}
        </Banner>
      ),
      /* The system took the driver offline because his location stopped arriving
          (usually the phone stopped the app, sometimes the network). The
          "Conectarme" button at the top is the way back, so no action here. */
    systemDrop: !isOnline && !!systemDropTime && (
        <Banner
          variant="warning"
          icon="cloud-offline-outline"
          message={t('home.system_drop_title', {
            time: systemDropTime,
            defaultValue: 'Te desconectamos a las {{time}}',
          })}
          subtitle={t('home.system_drop_subtitle', {
            defaultValue: 'Dejamos de recibir tu ubicación. Toca Conectarme para seguir recibiendo viajes.',
          })}
          onDismiss={onDismissSystemDrop}
          dismissLabel={t('home.system_drop_dismiss', { defaultValue: 'Ocultar' })}
          palette={palette}
        />
      ),
      /* 00726 (TG-64): a counted cancellation stops offers for a while. Online or not, the
          driver needs to know why nothing arrives. */
    offerPause: !!offerPauseTime && (
        <Banner
          variant="warning"
          icon="pause-circle-outline"
          message={t('home.offer_pause_title', {
            time: offerPauseTime,
            defaultValue: 'Sin ofertas hasta las {{time}}',
          })}
          subtitle={t('home.offer_pause_subtitle', {
            defaultValue: 'Cancelaste un viaje. Puedes seguir conectado, pero no te llegarán viajes hasta esa hora.',
          })}
          palette={palette}
        />
      ),
    selfie: (needsSelfieCheck || isSelfieProcessing) && (
        <Banner
          variant="warning"
          icon="camera-outline"
          message={t('verification.selfie_required')}
          actionLabel={
            !isSelfieProcessing
              ? t('verification.take_selfie')
              : t('verification.processing')
          }
          onActionPress={!isSelfieProcessing ? onSubmitSelfie : undefined}
          actionDisabled={selfieLoading || isSelfieProcessing}
          palette={palette}
        />
      ),
    autoNav: !autoNavSuspended && navCountdown !== null && nearestHotZone && (
        <Banner
          variant="info"
          icon="navigate"
          message={t('home.high_demand_zone', {
            seconds: navCountdown,
            defaultValue: 'Navegando a zona con alta demanda en {{seconds}}s',
          })}
          subtitle={t('home.active_zone_nearby', {
            distance: nearestHotZone.distance,
          })}
          actionLabel={t('home.stay_here', { defaultValue: 'Quedarme aquí' })}
          onActionPress={onCancelAutoNav}
          palette={palette}
        />
      ),
    fatigue: fatigueLevel !== 'none' && isOnline && !isOnBreak && (
        <Banner
          variant={fatigueLevel === 'firm' ? 'danger' : 'warning'}
          icon={fatigueLevel === 'firm' ? 'warning' : 'time-outline'}
          message={
            fatigueLevel === 'firm'
              ? t('home.fatigue_firm_title', {
                  hours: Math.floor(sessionHours),
                  defaultValue: 'Llevas {{hours}} h en línea. Para por seguridad.',
                })
              : t('home.fatigue_soft_title', {
                  hours: Math.floor(sessionHours),
                  defaultValue: 'Llevas {{hours}} h en línea',
                })
          }
          subtitle={
            fatigueLevel === 'firm'
              ? t('home.fatigue_firm_subtitle', {
                  defaultValue: 'Manejar fatigado es peligroso para ti y los pasajeros',
                })
              : t('home.fatigue_soft_subtitle', {
                  defaultValue: 'Considera descansar 15 minutos antes de seguir.',
                })
          }
          actionLabel={t('home.fatigue_take_break', { defaultValue: 'Tomar descanso' })}
          onActionPress={onToggleBreak}
          palette={palette}
        />
      ),
      /* Account housekeeping: without a confirmed address no receipt, status
          mail or contract reaches the driver (00635). Not while working — only
          offline or on a break — and dismissible for 7 days by the parent. */
    email: !!emailNotice && (!isOnline || isOnBreak) && (
        <Banner
          variant="info"
          icon="mail-unread-outline"
          message={t('email_notice.title', { ns: 'common', defaultValue: 'Confirma tu correo' })}
          subtitle={
            emailNotice.linkSent
              ? t('email_notice.sent', {
                  ns: 'common',
                  email: emailNotice.email,
                  defaultValue: 'Enlace enviado a {{email}}. Revisa tu correo, también la carpeta de spam.',
                })
              : `${t('email_notice.body', {
                  ns: 'common',
                  defaultValue: 'Sin confirmarlo no te llegan recibos ni avisos de tu cuenta.',
                })} ${emailNotice.email}`
          }
          actionLabel={t('email_notice.resend', { ns: 'common', defaultValue: 'Reenviar enlace' })}
          onActionPress={onResendEmailLink}
          actionDisabled={emailNotice.resending}
          onDismiss={onDismissEmailNotice}
          dismissLabel={t('email_notice.later', { ns: 'common', defaultValue: 'Ahora no' })}
          palette={palette}
        />
      ),
      /* Community, not operational — last on purpose, and dismissible. Only
          rendered when the admin has configured an invite link. */
    whatsapp: !!whatsappGroupUrl && (
        <Banner
          variant="info"
          icon="logo-whatsapp"
          message={t('home.whatsapp_group_title', {
            defaultValue: 'Grupo de WhatsApp de conductores',
          })}
          subtitle={t('home.whatsapp_group_subtitle', {
            defaultValue: 'Únete a la comunidad de conductores de TriciGo.',
          })}
          actionLabel={t('home.whatsapp_group_join', { defaultValue: 'Unirme al grupo' })}
          onActionPress={onJoinWhatsapp}
          onDismiss={onDismissWhatsapp}
          dismissLabel={t('home.whatsapp_group_dismiss', { defaultValue: 'Ocultar' })}
          palette={palette}
        />
      ),
  });
  // TG-110 B6 (round 2): the auto-navigation notice is not in the scrollable content but in the
  // pinned footer (SheetAction), so "Quedarme aquí" is in view while its countdown runs.
  const banners = notice && notice.key !== 'connection' && notice.key !== 'autoNav'
    ? <React.Fragment key={notice.key}>{notice.node}</React.Fragment>
    : null;
  const shownKey = notice?.key ?? null;
  useEffect(() => {
    onNoticeShown?.(shownKey);
  }, [onNoticeShown, shownKey]);

  const deliverySwitch = deliveryMode ? (
    <DeliveryModeSwitch
      mode={deliveryMode}
      saving={!!deliveryModeSaving}
      palette={palette}
      onChange={(on) => onSetDeliveriesOnly?.(on)}
      onOpenCargoSettings={() => router.push('/profile/cargo-settings')}
    />
  ) : null;
  const onlyDeliveries = deliveryMode === 'deliveries' || deliveryMode === 'bicycle';

  // ── What the sheet shows when it opens (TG-110): the day's numbers, the state and the one
  // notice. Its measured height sets the sheet's opening height (utils/homeSheet).
  const tod = getTimeOfDayKey();
  const greeting =
    tod === 'morning' ? t('home.greeting_morning', { defaultValue: 'Buen día' }) :
    tod === 'afternoon' ? t('home.greeting_afternoon', { defaultValue: 'Buenas tardes' }) :
    t('home.greeting_evening', { defaultValue: 'Buenas noches' });
  const firstName = userName ? (userName.split(' ')[0] ?? userName) : null;
  const greetingFull = firstName ? `${greeting}, ${firstName}` : greeting;
  const cmp = compareEarnings(todayEarnings?.amount ?? null, yesterdayEarnings?.amount ?? null);

  const peek = (
    <View onLayout={onPeekLayout}>
      <View onLayout={onSummaryLayout}>
        <HomeSummary
          variant={summaryVariant ?? 'full'}
          credit={credit ?? null}
          creditStale={!!creditStale}
          today={todayEarnings}
          onRetryToday={onRetryEarnings}
          lastRideEarning={lastRideEarning ?? null}
          compare={isOnline ? cmp : null}
          dimmed={isOnline && isOnBreak}
          t={t}
          palette={palette}
          isDark={isDark}
        />
      </View>
      {isOnline ? (
        <>
          {/* TG-113: on a break the break stays the state; the outage is said beside it. */}
          {isOnBreak && !reachable && <TripNotice surface="home" icon="cloud-offline-outline" text={t('home.reconnecting')} style={{ marginBottom: 10 }} />}
          <StatusPill
            variant={isOnBreak || !reachable ? 'break' : 'online'}
            pulseAnim={!isOnBreak && reachable ? statusDotPulse : undefined}
            label={
              isOnBreak
                ? t('home.break_status', { defaultValue: 'En descanso · No recibes solicitudes' })
                : !reachable
                  ? t('home.reconnecting')
                  : onlyDeliveries
                    ? t('home.idle_status_deliveries')
                    : t('home.idle_status', { defaultValue: 'En línea · Buscando viajes' })
            }
            palette={palette}
          />
        </>
      ) : (
        <>
          {/* The header shows only a grey dot off shift, so the words are here (TG-389). */}
          <StatusPill variant="offline" label={t('home.offline')} palette={palette} />
          {!(greetingGivesWay && banners) && (
            <RNText
              style={{
                fontFamily: 'Inter_700Bold',
                fontSize: 22,
                letterSpacing: -0.3,
                color: palette.ink.primary,
                marginBottom: 12,
              }}
            >
              {greetingFull}
            </RNText>
          )}
        </>
      )}
      {/* TG-113: what is left of a trip or an offer, before the one notice. After the day's numbers,
          so the lowest snap (homeSheetMustShow) still holds them and the action; the opening height
          counts these lines too (the peek is measured). */}
      {tripFeedback}
      {banners}
    </View>
  );

  // ── State 1: OFFLINE ──────────────────────────────────────────
  if (!isOnline) {
    return (
      <View style={styles.sheetContent}>
        {peek}

        {!!workVehicleLabel && (
          <WorkVehicleLine label={workVehicleLabel} type={workVehicleType} onChange={onChangeVehicle} t={t} palette={palette} />
        )}

        {deliverySwitch}

        {/* Yesterday recap */}
        {yesterdayEarnings?.amount != null && yesterdayEarnings.amount > 0 && (
          <RNText
            style={{
              fontSize: 13,
              color: palette.ink.secondary,
              textAlign: 'center',
              marginTop: 12,
              ...TABULAR,
            }}
          >
            {t('home.yesterday_recap', {
              amount: formatCUP(yesterdayEarnings.amount),
              trips: yesterdayEarnings.trips,
              defaultValue: 'Ayer ganaste {{amount}} · {{trips}} viajes',
            })}
          </RNText>
        )}
      </View>
    );
  }

  // ── State 2 & 3: ONLINE (IDLE or ON-BREAK) ─────────────────────
  return (
    <View style={styles.sheetContent}>
      {peek}
      {/* Online: the vehicle without "Cambiar" (it changes only offline). */}
      {!!workVehicleLabel && <WorkVehicleLine label={workVehicleLabel} type={workVehicleType} t={t} palette={palette} />}
      {deliverySwitch}

      {/* Smart suggestion card */}
      {!isOnBreak && nearestHotspot && (nearestHotspot.liveCount > 0 || nearestHotspot.source === 'popular') && (
        <Pressable
          onPress={() => {
            triggerHaptic('medium');
            onGoToSuggestion(nearestHotspot.lat, nearestHotspot.lng);
          }}
          style={({ pressed }) => [
            {
              padding: 14,
              marginTop: 10,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: palette.accent.warm,
              backgroundColor: palette.bg.elev1,
              ...CARD_SHADOW,
            },
            pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] },
          ]}
          accessibilityRole="button"
          accessibilityLabel={t('home.suggestion_a11y', {
            distance: nearestHotspot.distance,
            count: nearestHotspot.liveCount,
            defaultValue: 'Ir a zona caliente a {{distance}} km con {{count}} viajes esperando',
          })}
        >
          <RNText
            style={{
              fontSize: 11,
              fontWeight: '700',
              letterSpacing: 1.4,
              color: palette.accent.warm,
              textTransform: 'uppercase',
              marginBottom: 4,
            }}
          >
            {t('home.suggestion_label', { defaultValue: 'SUGERENCIA' })}
          </RNText>
          <RNText
            style={{
              fontSize: 15,
              fontWeight: '600',
              color: palette.ink.primary,
            }}
          >
            {nearestHotspot.source === 'popular' && nearestHotspot.liveCount === 0
              ? t('home.suggestion_body_popular', {
                  distance: nearestHotspot.distance,
                  defaultValue: 'Zona popular a {{distance}} km',
                })
              : t('home.suggestion_body', {
                  distance: nearestHotspot.distance,
                  count: nearestHotspot.liveCount,
                  defaultValue: 'Hotspot a {{distance}} km · {{count}} viajes activos',
                })}
          </RNText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 }}>
            <Ionicons name="arrow-forward" size={13} color={colors.brand.orange} />
            <RNText
              style={{
                fontSize: 12,
                color: colors.brand.orange,
                fontWeight: '700',
              }}
            >
              {t('home.suggestion_go', { defaultValue: 'Ir hacia allá' })}
            </RNText>
          </View>
        </Pressable>
      )}
    </View>
  );
}

/** The ink on the brand orange: 5.7:1 or more on the button's gradient, where white was 3.3:1 or less (TG-399). */
const ON_ORANGE = colors.brand.black;

/**
 * The action of each state, pinned to the bottom of the sheet (TG-110): "Conectarme" offline,
 * "Reanudar trabajo" on a break, "Pausar" and "Desconectar" online. It used to sit after the
 * greeting and the notices and could end up out of view.
 */
function SheetAction(props: SheetContentProps) {
  const { autoNavPinned, autoNavCompact, onActionLayout, onCountdownLayout, navCountdown, nearestHotZone, onCancelAutoNav, t, palette } = props;
  // TG-110 B6 (round 2): while it is the chosen notice, the auto-navigation countdown and its
  // "Quedarme aquí" sit here, in the pinned footer, in view at every sheet height and screen size.
  // m2 B5: on a screen where the full banner would hide the day's numbers, one row instead.
  const pinned = autoNavPinned && navCountdown !== null && nearestHotZone ? (autoNavCompact ? (
    <View
      testID="home-auto-nav"
      nativeID="home-auto-nav-compact"
      accessibilityRole="alert"
      onLayout={(e) => onCountdownLayout?.('compact', e)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}
    >
      <Ionicons name="navigate" size={16} color={palette.accent.warm} />
      <RNText style={{ flex: 1, fontSize: 13, fontWeight: '600', color: palette.ink.primary }}>
        {t('home.high_demand_zone', {
          seconds: navCountdown,
          defaultValue: 'Navegando a zona con alta demanda en {{seconds}}s',
        })}
      </RNText>
      <Pressable
        onPress={onCancelAutoNav}
        accessibilityRole="button"
        accessibilityLabel={t('home.stay_here', { defaultValue: 'Quedarme aquí' })}
        style={{ minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: palette.line, alignItems: 'center', justifyContent: 'center' }}
      >
        <RNText style={{ fontSize: 14, fontWeight: '700', color: palette.ink.primary }}>
          {t('home.stay_here', { defaultValue: 'Quedarme aquí' })}
        </RNText>
      </Pressable>
    </View>
  ) : (
    <View testID="home-auto-nav" nativeID="home-auto-nav-full" onLayout={(e) => onCountdownLayout?.('full', e)} style={{ marginBottom: 10 }}>
      <Banner
        variant="info"
        icon="navigate"
        message={t('home.high_demand_zone', {
          seconds: navCountdown,
          defaultValue: 'Navegando a zona con alta demanda en {{seconds}}s',
        })}
        subtitle={t('home.active_zone_nearby', {
          distance: nearestHotZone.distance,
        })}
        actionLabel={t('home.stay_here', { defaultValue: 'Quedarme aquí' })}
        onActionPress={onCancelAutoNav}
        palette={palette}
      />
    </View>
  )) : null;
  return (
    <>
      {pinned}
      <View onLayout={onActionLayout}>
        <SheetStateAction {...props} />
      </View>
    </>
  );
}

function SheetStateAction({
  isOnline,
  isOnBreak,
  isIneligible,
  toggling,
  togglingBreak,
  onToggleOnline,
  onToggleBreak,
  ctaScaleAnim,
  onCtaPressIn,
  onCtaPressOut,
  summaryVariant,
  t,
  palette,
}: SheetContentProps) {
  // Two buttons side by side cut "Desconectar" with the largest text of an iPhone.
  const { width: windowW, fontScale } = useWindowDimensions();
  const actionRow = homeActionsStacked({ windowW, fontScale }, isOnBreak)
    ? { row: styles.actionsStacked, button: styles.footerActionStacked }
    : { row: styles.actionsInARow, button: styles.footerAction };
  const reachable = useOnlineStatus();
  const GLOW_CTA = {
    shadowColor: '#FF4D00',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  };

  if (!isOnline) {
    // TG-113: without a reachable server "Conectarme" is off, and the reason sits under it.
    const off = toggling || isIneligible || !reachable;
    return (
      <>
      <Animated.View style={{ transform: [{ scale: ctaScaleAnim }], ...GLOW_CTA }}>
        <Pressable
          onPressIn={onCtaPressIn}
          onPressOut={onCtaPressOut}
          onPress={() => { if (reachable) { triggerHaptic('heavy'); onToggleOnline(); } }}
          disabled={off}
          accessibilityRole="switch"
          accessibilityState={{ checked: false, disabled: off }}
          accessibilityLabel={t('home.go_online', { defaultValue: 'Conectarme' })}
          style={[
            { borderRadius: 20, overflow: 'hidden' },
            off && styles.disabled,
          ]}
        >
          <LinearGradient
            colors={[colors.brand.orange, palette.accent.warm]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              paddingVertical: 18,
              paddingHorizontal: 16,
              minHeight: 60,
            }}
          >
            <Ionicons name="power" size={22} color={ON_ORANGE} />
            <RNText
              style={{
                color: ON_ORANGE,
                fontFamily: 'Inter_800ExtraBold',
                fontSize: 17,
                marginLeft: 10,
                letterSpacing: 0.3,
              }}
            >
              {toggling
                ? t('home.connecting', { defaultValue: 'Conectando...' })
                : t('home.go_online', { defaultValue: 'Conectarme' })}
            </RNText>
          </LinearGradient>
        </Pressable>
      </Animated.View>
      {!reachable && (
        <RNText accessibilityRole="alert" style={{ color: palette.ink.secondary, textAlign: 'center', marginTop: HOME_CONNECTION_LINE.gap, lineHeight: HOME_CONNECTION_LINE.line }}>
          {t('common.connection_required')}
        </RNText>
      )}
      </>
    );
  }

  // m3 B4: on a small phone (the compact summary), "Reanudar trabajo" and "Desconectar" share one
  // row (48 pt) instead of two (104 pt), so the day's numbers stay in view above them.
  if (isOnBreak && summaryVariant === 'compact') {
    return (
      <View style={actionRow.row}>
        <Pressable
          onPress={() => { triggerHaptic('medium'); onToggleBreak(); }}
          disabled={togglingBreak}
          accessibilityRole="button"
          accessibilityLabel={t('home.resume_work', { defaultValue: 'Reanudar trabajo' })}
          style={[actionRow.button, { backgroundColor: colors.brand.orange, borderRadius: 16 }, togglingBreak && styles.disabled]}
        >
          <Ionicons name="play" size={16} color={ON_ORANGE} />
          <RNText numberOfLines={1} style={{ color: ON_ORANGE, fontFamily: 'Inter_800ExtraBold', fontSize: 14, lineHeight: HOME_ACTION.line, marginLeft: 6 }}>
            {togglingBreak
              ? t('home.resuming', { defaultValue: 'Reanudando…' })
              : t('home.resume_work', { defaultValue: 'Reanudar trabajo' })}
          </RNText>
        </Pressable>
        <Pressable
          onPress={() => { triggerHaptic('light'); onToggleOnline(); }}
          disabled={toggling}
          accessibilityRole="button"
          accessibilityLabel={t('home.disconnect_full', { defaultValue: 'Desconectar completamente' })}
          style={[actionRow.button, { backgroundColor: palette.bg.elev2, borderRadius: 16 }, toggling && styles.disabled]}
        >
          <Ionicons name="power" size={16} color={STATE_DANGER} />
          <RNText numberOfLines={1} style={{ fontSize: 14, lineHeight: HOME_ACTION.line, fontWeight: '600', color: palette.ink.primary, marginLeft: 6 }}>
            {t('home.disconnect', { defaultValue: 'Desconectar' })}
          </RNText>
        </Pressable>
      </View>
    );
  }

  if (isOnBreak) {
    return (
      <>
        <Animated.View style={{ transform: [{ scale: ctaScaleAnim }], ...GLOW_CTA }}>
          <Pressable
            onPressIn={onCtaPressIn}
            onPressOut={onCtaPressOut}
            onPress={() => { triggerHaptic('medium'); onToggleBreak(); }}
            disabled={togglingBreak}
            accessibilityRole="button"
            accessibilityLabel={t('home.resume_work', { defaultValue: 'Reanudar trabajo' })}
            style={[
              { borderRadius: 20, overflow: 'hidden' },
              togglingBreak && styles.disabled,
            ]}
          >
            <LinearGradient
              colors={[colors.brand.orange, palette.accent.warm]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                paddingVertical: 16,
                paddingHorizontal: 16,
                minHeight: 56,
              }}
            >
              <Ionicons name="play" size={18} color={ON_ORANGE} />
              <RNText
                style={{
                  color: ON_ORANGE,
                  fontFamily: 'Inter_800ExtraBold',
                  fontSize: 16,
                  marginLeft: 8,
                  letterSpacing: 0.3,
                }}
              >
                {togglingBreak
                  ? t('home.resuming', { defaultValue: 'Reanudando…' })
                  : t('home.resume_work', { defaultValue: 'Reanudar trabajo' })}
              </RNText>
            </LinearGradient>
          </Pressable>
        </Animated.View>

        <Pressable
          onPress={() => { triggerHaptic('light'); onToggleOnline(); }}
          disabled={toggling}
          style={{
            marginTop: 4,
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 44,
          }}
          accessibilityRole="button"
          accessibilityLabel={t('home.disconnect_full', { defaultValue: 'Desconectar completamente' })}
        >
          <RNText
            style={{
              fontSize: 13,
              color: palette.ink.secondary,
              textDecorationLine: 'underline',
            }}
          >
            {t('home.disconnect_full', { defaultValue: 'Desconectar completamente' })}
          </RNText>
        </Pressable>
      </>
    );
  }

  return (
    <View style={actionRow.row}>
      <Pressable
        onPress={() => { triggerHaptic('light'); onToggleBreak(); }}
        disabled={togglingBreak}
        style={[
          actionRow.button,
          {
            borderWidth: 1,
            borderColor: palette.line,
            backgroundColor: 'transparent',
            borderRadius: 16,
          },
          togglingBreak && styles.disabled,
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('home.pause', { defaultValue: 'Pausar' })}
      >
        <Ionicons name="pause" size={16} color={palette.ink.secondary} />
        <RNText
          numberOfLines={1}
          style={{
            fontSize: 14,
            lineHeight: HOME_ACTION.line,
            fontWeight: '600',
            color: palette.ink.secondary,
            marginLeft: 6,
          }}
        >
          {t('home.pause', { defaultValue: 'Pausar' })}
        </RNText>
      </Pressable>
      <Pressable
        onPress={() => { triggerHaptic('medium'); onToggleOnline(); }}
        disabled={toggling}
        style={[
          actionRow.button,
          {
            backgroundColor: palette.bg.elev2,
            borderRadius: 16,
          },
          toggling && styles.disabled,
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('home.disconnect', { defaultValue: 'Desconectar' })}
      >
        <Ionicons name="power" size={16} color={STATE_DANGER} />
        <RNText
          numberOfLines={1}
          style={{
            fontSize: 14,
            lineHeight: HOME_ACTION.line,
            fontWeight: '600',
            // The red was 3.3:1 on this button: it stays in the icon, like on a break.
            color: palette.ink.primary,
            marginLeft: 6,
          }}
        >
          {toggling
            ? t('home.disconnecting', { defaultValue: 'Desconectando...' })
            : t('home.disconnect', { defaultValue: 'Desconectar' })}
        </RNText>
      </Pressable>
    </View>
  );
}

/**
 * The day's numbers, first on the sheet online and offline (TG-110 point 2): the TriciCoin
 * balance (without it the driver cannot accept rides) and today's earnings, plus "+2.210 CUP"
 * for the ride just closed when the server stands behind that figure (utils/lastRideEarning).
 * A day whose amount could not be read says so and can be asked again (TG-36): never 0 CUP.
 */
function HomeSummary({
  variant,
  credit,
  creditStale,
  today,
  onRetryToday,
  lastRideEarning,
  compare,
  dimmed,
  t,
  palette,
}: {
  variant: HomeSummaryVariant;
  credit: number | null;
  creditStale: boolean;
  today: { amount: number | null; trips: number | null } | null;
  onRetryToday?: () => void;
  lastRideEarning: number | null;
  compare: ReturnType<typeof compareEarnings> | null;
  dimmed: boolean;
  t: SheetContentProps['t'];
  palette: Palette;
  isDark: boolean;
}) {
  // m3 B4: every line has the height utils/homeSheet declares (HOME_SUMMARY_LINES), so the sheet
  // knows before laying it out how tall each form is.
  const m = HOME_SUMMARY_LINES[variant];
  const compact = variant === 'compact';
  const unread = homeTodayUnread(today);
  const label = {
    fontSize: compact ? 11 : 12, lineHeight: m.label, fontWeight: '600' as const,
    color: palette.ink.secondary, marginBottom: m.labelGap,
  };
  // The balance and today's amount in one size, whatever the phone's text size: neither may read as
  // the smaller one. The label names the TriciCoin, so the balance is only its number.
  const { fontScale } = useWindowDimensions();
  const [columnW, setColumnW] = useState(0);
  const creditText = credit == null ? '—' : balanceNumber(credit);
  const todayText = today?.amount == null ? '—' : formatCUP(today.amount);
  const amount = {
    fontFamily: 'Inter_800ExtraBold',
    fontSize: commonAmountSize([creditText, todayText], {
      base: compact ? 16 : 20, width: columnW, fontScale, letterSpacing: -0.4,
    }),
    lineHeight: m.amount,
    letterSpacing: -0.4,
    color: palette.ink.primary,
    ...TABULAR,
  };
  const line = { fontSize: compact ? 11 : 12, lineHeight: m.line, marginTop: m.lineGap, ...TABULAR };
  // TG-150, as `Text` of @tricigo/ui does: to shrink a text, an iPhone also asks for its height, and
  // the fixed line does not shrink with it. With the box a fraction below the line it came out at
  // 4 points. The margin gives the extra point back, so the card keeps HOME_SUMMARY_LINES' height.
  const shrinks = (lineHeight: number, marginBottom = 0) => (Platform.OS === 'ios'
    ? { minHeight: Math.ceil(lineHeight * fontScale) + 1, marginBottom: marginBottom - 1 }
    : null);
  return (
    <View
      testID="home-summary"
      {...({ dataSet: { variant } } as object)}
      style={[
        {
          flexDirection: 'row',
          backgroundColor: palette.bg.elev1,
          borderWidth: 1,
          borderColor: palette.line,
          borderRadius: compact ? 12 : 16,
          paddingVertical: m.padV,
          paddingHorizontal: compact ? 12 : 14,
          marginBottom: compact ? 8 : 12,
          gap: compact ? 10 : 12,
        },
        dimmed && { opacity: 0.8 },
      ]}
    >
      <View style={{ flex: 1 }} onLayout={(e) => setColumnW(Math.floor(e.nativeEvent.layout.width))}>
        <RNText style={[label, shrinks(m.label, m.labelGap)]} numberOfLines={1} adjustsFontSizeToFit>
          {creditStale
            ? t('home.balance_last_known', { defaultValue: 'Último saldo TriciCoin' })
            : t('wallet.balance_label', { defaultValue: 'Saldo TriciCoin' })}
        </RNText>
        <RNText style={[amount, shrinks(m.amount)]} numberOfLines={1} adjustsFontSizeToFit>
          {creditText}
        </RNText>
      </View>
      <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: palette.line }} />
      <View style={{ flex: 1 }}>
        <RNText style={label} numberOfLines={1}>{t('home.today', { defaultValue: 'Hoy' })}</RNText>
        <RNText style={[amount, shrinks(m.amount)]} numberOfLines={1} adjustsFontSizeToFit>
          {todayText}
        </RNText>
        {homeSummaryHasTrips(variant, unread) && (
          <RNText style={{ ...line, color: palette.ink.secondary }} numberOfLines={1}>
            {/* On its way: the line stays, empty, because the sheet counts its height (HOME_SUMMARY_LINES). */}
            {today?.trips == null ? '\u00A0' : t('home.trips_count', { count: today.trips, defaultValue: '{{count}} viajes' })}
          </RNText>
        )}
        {unread && (
          <>
            <RNText accessibilityRole="alert" style={[{ ...line, color: palette.ink.secondary }, shrinks(m.line)]} numberOfLines={1} adjustsFontSizeToFit>
              {t('earnings.amount_unread')}
            </RNText>
            {/* 44 pt to the finger: the slop covers the lines above, inside the card (a touch does not
                reach past the parent's edge). */}
            <Pressable
              onPress={onRetryToday}
              hitSlop={{ top: 44 - m.line, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={t('common.retry')}
            >
              <RNText style={[{ ...line, fontWeight: '700', color: palette.ink.primary, textDecorationLine: 'underline' }, shrinks(m.line)]} numberOfLines={1} adjustsFontSizeToFit>
                {t('common.retry')}
              </RNText>
            </Pressable>
          </>
        )}
        {/* A line of its own: beside the trips it was cut on a narrow phone. The compact form has no room for it.
            With large text it is made smaller to fit, as the amounts are: it read "0% vs a…". */}
        {!compact && compare?.symbol && compare.delta !== null && (
          <RNText style={[{ ...line, color: palette.ink.secondary }, shrinks(m.line)]} numberOfLines={1} adjustsFontSizeToFit>
            {`${compare.symbol} ${Math.abs(compare.delta)}% ${t('home.compare_yesterday', { defaultValue: 'vs ayer' })}`}
          </RNText>
        )}
        {lastRideEarning != null && (
          <RNText style={[{ ...line, fontWeight: '700', color: palette.ink.primary }, compact && shrinks(m.line)]} numberOfLines={compact ? 1 : undefined} adjustsFontSizeToFit={compact}>
            {t('home.last_ride_earning', {
              amount: formatCUP(lastRideEarning),
              defaultValue: '+{{amount}} en tu último viaje',
            })}
          </RNText>
        )}
      </View>
    </View>
  );
}

// ─── Subcomponents ─────────────────────────────────────────────────────────────

/** 00745: "Trabajas con: Moto · P481516", and "Cambiar" while offline. */
function WorkVehicleLine({
  label,
  type,
  onChange,
  t,
  palette,
}: {
  label: string;
  type?: VehicleType;
  onChange?: () => void;
  t: SheetContentProps['t'];
  palette: Palette;
}) {
  const vehicle = workVehicle(type);
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 12, marginBottom: 4 }}
    >
      {vehicle ? (
        <Image
          source={vehicle.image}
          accessibilityLabel={t(vehicle.labelKey)}
          style={{ width: 32, height: 24 }}
          resizeMode="contain"
        />
      ) : null}
      <RNText
        numberOfLines={1}
        style={{ flexShrink: 1, fontSize: 13, color: palette.ink.secondary, marginLeft: 6 }}
      >
        {t('home.working_with', { defaultValue: 'Trabajas con: {{vehicle}}', vehicle: label })}
      </RNText>
      {onChange ? (
        <Pressable
          onPress={() => { triggerHaptic('light'); onChange(); }}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t('home.change_vehicle_a11y', { defaultValue: 'Cambiar el vehículo con el que trabajas' })}
        >
          <RNText style={{ fontSize: 13, fontWeight: '700', color: colors.brand.orange, marginLeft: 10 }}>
            {t('home.change_vehicle', { defaultValue: 'Cambiar' })}
          </RNText>
        </Pressable>
      ) : null}
    </View>
  );
}

interface BannerProps {
  variant: 'danger' | 'warning' | 'info';
  icon: keyof typeof Ionicons.glyphMap;
  message: string;
  subtitle?: string;
  actionLabel?: string;
  onActionPress?: () => void;
  actionDisabled?: boolean;
  /** When set, a close (×) button is shown that calls this. */
  onDismiss?: () => void;
  dismissLabel?: string;
  children?: React.ReactNode;
  palette: Palette;
}

function LocationAccuracyAction({ accuracy, enabling, palette }: { accuracy?: AccuracyRequest; enabling: boolean; palette: Palette }) {
  const { t } = useTranslation('driver');
  const [networkUnavailable, setNetworkUnavailable] = useState(false);
  const mountedRef = useRef(false);
  const statusRequestRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refreshProviderStatus = useCallback(async () => {
    const request = ++statusRequestRef.current;
    let unavailable = false;
    try {
      const status = await Location.getProviderStatusAsync();
      unavailable = status.networkAvailable === false;
    } catch {
      // Leave the action hidden if the provider status could not be read.
    }
    if (mountedRef.current && request === statusRequestRef.current) {
      setNetworkUnavailable(unavailable);
    }
  }, []);

  useRefreshOnFocus(refreshProviderStatus);
  useEffect(() => {
    // A mounted tab can show the notice before it regains focus.
    if (statusRequestRef.current === 0) void refreshProviderStatus();
  }, [refreshProviderStatus]);

  async function enableAccuracy() {
    // m2 R1: the request (and the retry after a "yes") belongs to the sheet's outer part; this
    // copy may be gone, mounted again, when the dialog answers.
    if (!accuracy || enabling) return;
    const accepted = await accuracy.enable();
    if (accepted && mountedRef.current) void refreshProviderStatus();
  }

  if (!networkUnavailable) return null;
  return (
    <BannerAction
      label={t('home.location_accuracy_action')}
      hint={t('home.location_accuracy_hint')}
      disabled={enabling}
      onPress={enableAccuracy}
      palette={palette}
    />
  );
}

function BannerAction({ label, hint, disabled, onPress, palette }: {
  label: string;
  hint?: string;
  disabled?: boolean;
  onPress: () => void;
  palette: Palette;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={14}
      accessibilityRole="button"
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
    >
      {/* TG-110 B9: a waiting action ("Buscando tu ubicación…") is not faded (opacity 0.5 gave
          3.3:1): it reads in the secondary ink, without the underline that marks a link. */}
      <RNText
        style={{
          fontSize: 12,
          color: disabled ? palette.ink.secondary : palette.ink.primary,
          fontWeight: '700',
          textDecorationLine: disabled ? 'none' : 'underline',
          marginTop: 4,
        }}
      >
        {label}
      </RNText>
    </Pressable>
  );
}

function Banner({
  variant,
  icon,
  message,
  subtitle,
  actionLabel,
  onActionPress,
  actionDisabled,
  onDismiss,
  dismissLabel,
  children,
  palette,
}: BannerProps) {
  const { t } = useTranslation('driver');
  const accent =
    variant === 'danger' ? STATE_DANGER :
    variant === 'warning' ? STATE_WARNING :
    STATE_INFO;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        backgroundColor: `${accent}1A`,
        borderWidth: 1,
        borderColor: `${accent}4D`,
        borderRadius: 12,
        padding: 12,
        marginBottom: 10,
        gap: 8,
      }}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <Ionicons name={icon} size={16} color={accent} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        {/* The title and the action read in the sheet's ink: in their state color they were 1.9:1
            (amber), 3.2:1 (red) and 3.2:1 (blue) (TG-110). The icon and the border keep the color. */}
        <RNText style={{ fontSize: 13, fontWeight: '600', color: palette.ink.primary }}>
          {message}
        </RNText>
        {subtitle && (
          <RNText style={{ fontSize: 11, color: palette.ink.secondary, marginTop: 2 }}>
            {subtitle}
          </RNText>
        )}
        {actionLabel && onActionPress && (
          <BannerAction
            label={actionLabel}
            onPress={onActionPress}
            disabled={actionDisabled}
            palette={palette}
          />
        )}
        {children}
      </View>
      {onDismiss && (
        <Pressable
          onPress={onDismiss}
          hitSlop={14}
          accessibilityRole="button"
          accessibilityLabel={dismissLabel ?? t('close', { ns: 'common', defaultValue: 'Cerrar' })}
          style={{ marginTop: 1 }}
        >
          <Ionicons name="close" size={16} color={palette.ink.secondary} />
        </Pressable>
      )}
    </View>
  );
}

interface StatusPillProps {
  variant: 'online' | 'break' | 'offline';
  label: string;
  pulseAnim?: Animated.Value;
  palette: Palette;
}

function StatusPill({ variant, label, pulseAnim, palette }: StatusPillProps) {
  const dotColor = variant === 'online' ? STATE_SUCCESS : variant === 'offline' ? STATE_OFFLINE : STATE_WARNING;
  // On its own tint, on the light sheet, amber was 1.89:1 (TG-406) and green 2.0:1. The grey is for the dot only.
  const labelColor =
    variant === 'offline' ? palette.ink.secondary
      : palette === cubanDark ? dotColor
        : variant === 'break' ? colors.warning.dark : colors.success.dark;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        alignSelf: 'flex-start',
        backgroundColor: `${dotColor}22`,
        paddingVertical: 5,
        paddingHorizontal: 12,
        borderRadius: 9999,
        marginBottom: 12,
      }}
      accessibilityRole="text"
      accessibilityLabel={label}
    >
      <Animated.View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: dotColor,
          opacity: pulseAnim ?? 1,
        }}
      />
      <RNText
        style={{
          fontSize: 12,
          fontWeight: '700',
          color: labelColor,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
        }}
      >
        {label}
      </RNText>
    </View>
  );
}

// ─── Styles (layout only) ──────────────────────────────────────────────────────

const styles = StyleSheet.create({
  desktopSidebar: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: 400,
    zIndex: 20,
  },
  desktopSidebarInner: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 24,
  },
  sheetContent: {
    paddingTop: 4,
  },
  actionsInARow: { flexDirection: 'row', gap: HOME_ACTION.gap },
  footerAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    minHeight: 48,
  },
  // One under the other when the words of both do not fit (homeActionsStacked, which gives the height too).
  actionsStacked: { gap: HOME_ACTION.gap },
  footerActionStacked: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: HOME_ACTION.minH,
    paddingHorizontal: 12,
    paddingVertical: HOME_ACTION.padV,
  },
  disabled: {
    opacity: 0.5,
  },
});
