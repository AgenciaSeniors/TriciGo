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
  Image,
  Platform,
  StyleSheet,
  Text as RNText,
  useColorScheme,
  type GestureResponderEvent,
} from 'react-native';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { SheetTopReporter } from './SheetTopReporter';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';
import { Ionicons } from '@expo/vector-icons';
import { cubanLight, cubanDark, colors } from '@tricigo/theme';
import { formatCUP, triggerHaptic } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useResponsive } from '@tricigo/ui/hooks/useResponsive';
import { router } from 'expo-router';
import { DeliveryModeSwitch } from '@/components/DeliveryModeSwitch';
import type { DeliveryMode } from '@/hooks/useDeliveryMode';
import type { VehicleType } from '@tricigo/types';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { TripNotice } from '@/components/trip/TripNotice';
import { workVehicle } from '@/utils/offerVehicle';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import type { HomeSheetCover } from '@/stores/homeSheet.store';
import { homeSheetStops, sheetIndexAfterStopsChange } from '@/utils/homeSheetStops';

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
  /** TG-8: told where the sheet is, on mount and each time it moves. */
  onSheetCover?: (cover: HomeSheetCover) => void;
  /**
   * TG-8 (TG8-02): the tallest the sheet may rest, in points of its container, so the map
   * keeps the logo's strip under the header. Omitted: 85 % as always.
   */
  maxSheetPx?: number | null;
  /** The sheet's container (the tab screen), to read its percent stops in points (TG8-C3-05). */
  containerPx?: number | null;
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
  /** Null while it is being read; `amount` null when it could not be read. */
  todayEarnings: { amount: number | null; trips: number | null } | null;
  yesterdayEarnings: { amount: number | null; trips: number } | null;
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

// ─── Snap configuration ───────────────────────────────────────────────────────

// Two ladders, because the lowest snap means opposite things per state.
//
// ONLINE: the driver is working and wants the map. Collapsing to a sliver is
// useful — everything they need (trip card, offers) arrives as an overlay.
//
// OFFLINE: the sheet holds "Conectarme", the ONE control that starts a shift,
// and it sits below the greeting and any banners. At 18% it scrolls out of
// sight and the driver is left staring at a blank white panel with a
// #CBD5E1-on-white grab handle as the only hint that anything is hidden. That
// is a dead end: no offers, no explanation, and the CTA is not reachable from
// anywhere else on the screen. Reported from the field 2026-07-31 with a
// screenshot of exactly that empty panel — the driver had been approved for
// nine hours and had never once been online.
//
// So while offline the ladder starts high enough to always show the CTA. The
// driver can still pull it up for more, just not down past the thing they came
// to tap. `primary-action`: the screen's single primary CTA must be reachable
// in every state the screen can be in.
const SNAP_POINTS_ONLINE: [string, string, string] = ['18%', '45%', '85%'];
const SNAP_POINTS_OFFLINE: [string, string, string] = ['45%', '65%', '85%'];
const DEFAULT_SNAP_INDEX_ONLINE = 1;
// Offline opens at the floor: it already clears the CTA, and starting higher
// would bury the map the driver uses to decide whether it is worth going out.
const DEFAULT_SNAP_INDEX_OFFLINE = 0;

// ─── Helpers ──────────────────────────────────────────────────────────────────

type SheetHandle = NonNullable<NonNullable<React.ComponentProps<typeof DraggableSheet>['sheetRef']>['current']>;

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

  const content = <SheetContent {...props} t={t} palette={palette} isDark={isDark} />;
  const shift = props.isOnline ? 'on' : 'off';
  const initialIndex = props.isOnline ? DEFAULT_SNAP_INDEX_ONLINE : DEFAULT_SNAP_INDEX_OFFLINE;
  const { maxSheetPx, containerPx } = props;
  // TG-463: stops that change while the library opens the sheet can leave it closed, and "Conectarme"
  // with it. The limit is measured after the mount, so it waits for the first onChange: it opened.
  const [openedAs, setOpenedAs] = useState<string | null>(null);
  const limit = (Platform.OS === 'web' || openedAs === shift) && typeof maxSheetPx === 'number' && Number.isFinite(maxSheetPx)
    ? maxSheetPx
    : undefined;
  // TG8-02: the tallest rest never reaches the logo's strip under the header. One min():
  // the library takes a number as points and a string as a percent of its container.
  // TG8-C3-05: every stop goes through it (homeSheetStops); a cap under the resting stop
  // leaves master's ladder, so the sheet still shows its content. The resting stop keeps its index.
  // The same array while nothing changes: the library works its stops out again for a new one.
  const { stops: ladder, capped } = useMemo(
    () => homeSheetStops(shift === 'on' ? SNAP_POINTS_ONLINE : SNAP_POINTS_OFFLINE, initialIndex, containerPx, limit),
    [shift, initialIndex, containerPx, limit],
  );
  const cap = capped ? limit : undefined;
  // TG8-C4-03: when the cap moves (the high-demand notice under the header comes or goes),
  // gorhom keeps its index; if that index is gone it does not move at all and stays over
  // the new limit. The index the sheet rests at is followed here, and one past the new
  // stops goes to the highest stop that is still there.
  const sheetRef = useRef<SheetHandle | null>(null);
  const sheetIndex = useRef<number>(initialIndex);
  const lastLadder = useRef({ shift, ladder });
  useEffect(() => {
    const last = lastLadder.current;
    lastLadder.current = { shift, ladder };
    if (last.ladder === ladder) return;
    // The online⇄offline flip remounts the sheet at its initial index.
    if (last.shift !== shift) { sheetIndex.current = initialIndex; return; }
    if (sheetIndexAfterStopsChange(sheetIndex.current, ladder.length) === 'top') sheetRef.current?.expand();
  }, [shift, ladder, initialIndex]);
  // Always the same function: a new one makes the library build its gestures again, under a finger.
  const onIndex = useCallback((index: number) => {
    sheetIndex.current = index;
    if (index >= 0) setOpenedAs(shift);
  }, [shift]);
  const { onSheetCover } = props;
  // TG-8: the desktop sidebar sits on the right and covers nothing at the map's bottom;
  // the web panel reports its own height; the native sheet its real top (SheetTopReporter).
  useEffect(() => {
    if (isDesktop) onSheetCover?.({ px: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop]);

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
        <View style={styles.desktopSidebarInner}>{content}</View>
      </View>
    );
  }

  return (
    <DraggableSheet
      // Remount on the online⇄offline flip so the sheet re-snaps to the new
      // ladder's initial index. Without the key it keeps whatever index the
      // driver last dragged to, which is how the CTA got buried in the first
      // place: drag down while online, go offline, and index 0 now means 18%.
      key={props.isOnline ? 'sheet-online' : 'sheet-offline'}
      snapPoints={ladder}
      // The rest the library adds for the content's height, too.
      maxDynamicContentSize={cap}
      initialIndex={initialIndex}
      sheetRef={sheetRef}
      onChange={onIndex}
      theme={isDark ? 'dark' : 'light'}
      scrollable
      onWebHeight={(height) => onSheetCover?.({ px: height })}
      // The web panel grows with its content: the same cap (TG8-07).
      style={Platform.OS === 'web' && cap !== undefined ? { maxHeight: cap } : undefined}
    >
      {Platform.OS !== 'web' && onSheetCover ? <SheetTopReporter onTop={(top) => onSheetCover({ top: Math.round(top) })} /> : null}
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

interface SheetContentProps extends HomeBottomSheetProps {
  t: (key: string, opts?: Record<string, unknown>) => string;
  palette: Palette;
  isDark: boolean;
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
  ctaScaleAnim,
  onCtaPressIn,
  onCtaPressOut,
  t,
  palette,
  isDark,
}: SheetContentProps) {
  // Shadows
  const GLOW_CTA = {
    shadowColor: '#FF4D00',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  };
  const HERO_SHADOW = {
    shadowColor: '#FF4D00',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: isDark ? 0.22 : 0.12,
    shadowRadius: 18,
    elevation: 8,
  };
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

  // ── Banners ──────────────────────────────────────────────────
  const banners = (
    <>
      {/* First: while offline this is the reason "Conectarme", right above, is off. */}
      {isIneligible && (
        <Banner
          variant="danger"
          icon="warning-outline"
          message={t('home.ineligible_banner')}
          // The message tells the driver to recharge; until now it gave them
          // no way to get there, on the one screen where they are blocked
          // from working. The eligibility check refetches on focus, so
          // returning from the Wallet clears the banner on its own.
          //
          // `home.ineligible_recharge` already existed — written and
          // translated into es/en/pt, and referenced by nothing. The label
          // for this button was authored; the button was never built.
          actionLabel={t('home.ineligible_recharge')}
          onActionPress={() => router.push('/(tabs)/wallet')}
          palette={palette}
        />
      )}
      {/* Next on purpose: with notifications off, no ride offer can reach
          this driver at all, so every other banner is secondary. Shown while
          offline too — it is the thing to fix BEFORE starting a shift. */}
      {notificationsBlocked && (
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
      )}
      {/* TG-77: "En línea" without a position on the server is a driver
          dispatch cannot see. Never leave that silent. */}
      {isOnline && !!locationMissing && (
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
            <LocationAccuracyAction onRetryLocation={onRetryLocation} />
          )}
        </Banner>
      )}
      {/* The system took the driver offline because his location stopped arriving
          (usually the phone stopped the app, sometimes the network). The
          "Conectarme" button at the top is the way back, so no action here. */}
      {!isOnline && !!systemDropTime && (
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
      )}
      {/* 00726 (TG-64): a counted cancellation stops offers for a while. Online or not, the
          driver needs to know why nothing arrives. */}
      {!!offerPauseTime && (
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
      )}
      {(needsSelfieCheck || isSelfieProcessing) && (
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
      )}
      {navCountdown !== null && nearestHotZone && (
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
      )}
      {fatigueLevel !== 'none' && isOnline && !isOnBreak && (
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
      )}
      {/* Account housekeeping: without a confirmed address no receipt, status
          mail or contract reaches the driver (00635). Not while working — only
          offline or on a break — and dismissible for 7 days by the parent. */}
      {!!emailNotice && (!isOnline || isOnBreak) && (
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
      )}
      {/* Community, not operational — last on purpose, and dismissible. Only
          rendered when the admin has configured an invite link. */}
      {!!whatsappGroupUrl && (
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
      )}
    </>
  );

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

  // ── State 1: OFFLINE ──────────────────────────────────────────
  if (!isOnline) {
    const tod = getTimeOfDayKey();
    const greeting =
      tod === 'morning' ? t('home.greeting_morning', { defaultValue: 'Buen día' }) :
      tod === 'afternoon' ? t('home.greeting_afternoon', { defaultValue: 'Buenas tardes' }) :
      t('home.greeting_evening', { defaultValue: 'Buenas noches' });
    const firstName = userName ? (userName.split(' ')[0] ?? userName) : null;
    const greetingFull = firstName ? `${greeting}, ${firstName}` : greeting;

    return (
      <View style={styles.sheetContent}>
        {/* The header shows only a grey dot off shift, so the words are here (TG-389). */}
        <StatusPill variant="offline" label={t('home.offline')} palette={palette} />

        {/* Greeting */}
        <RNText
          style={{
            fontFamily: 'Inter_700Bold',
            fontSize: 22,
            letterSpacing: -0.3,
            color: palette.ink.primary,
            marginBottom: 16,
          }}
        >
          {greetingFull}
        </RNText>

        {/* Primary CTA — Cuban gradient + glow. Above the banners, never under them: the sheet
            opens at 45 % and three notices (notifications off, "Te desconectamos a las…", the
            WhatsApp group) pushed it out of sight (TG-96). However many notices there are, the
            button stays where the sheet opens, and the notices follow it. */}
        <Animated.View style={{ transform: [{ scale: ctaScaleAnim }], ...GLOW_CTA }}>
          <Pressable
            onPressIn={onCtaPressIn}
            onPressOut={onCtaPressOut}
            onPress={() => { if (reachable) { triggerHaptic('heavy'); onToggleOnline(); } }}
            disabled={toggling || isIneligible || !reachable}
            accessibilityRole="switch"
            accessibilityState={{ checked: false, disabled: toggling || isIneligible || !reachable }}
            accessibilityLabel={t('home.go_online', { defaultValue: 'Conectarme' })}
            style={[
              { borderRadius: 20, overflow: 'hidden' },
              (toggling || isIneligible || !reachable) && styles.disabled,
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
              <Ionicons name="power" size={22} color={colors.brand.black} />
              <RNText
                style={{
                  color: colors.brand.black,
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

        {!!workVehicleLabel && (
          <WorkVehicleLine label={workVehicleLabel} type={workVehicleType} onChange={onChangeVehicle} t={t} palette={palette} />
        )}

        {!reachable && <TripNotice surface="home" icon="cloud-offline-outline" alert text={t('common.connection_required')} style={{ marginTop: 12 }} />}
        {deliverySwitch}

        <View style={{ marginTop: 16 }}>{tripFeedback}{banners}</View>

        {/* Yesterday recap */}
        {yesterdayEarnings?.amount != null && yesterdayEarnings.amount > 0 && (
          <RNText
            style={{
              fontSize: 13,
              color: palette.ink.secondary,
              textAlign: 'center',
              marginTop: 16,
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
  const cmp = compareEarnings(todayEarnings?.amount ?? null, yesterdayEarnings?.amount ?? null);

  return (
    <View style={styles.sheetContent}>
      {tripFeedback}
      {banners}
      {isOnBreak && !reachable && <TripNotice surface="home" icon="cloud-offline-outline" text={t('home.reconnecting')} style={{ marginBottom: 10 }} />}

      {/* Status pill */}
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
      {/* Online: the vehicle without "Cambiar" (it changes only offline). */}
      {!!workVehicleLabel && <WorkVehicleLine label={workVehicleLabel} type={workVehicleType} t={t} palette={palette} />}

      {deliverySwitch}

      {/* Hero earnings card — Cuban gradient + orange glow corner */}
      <View
        style={[
          { borderRadius: 20, overflow: 'hidden', marginTop: 4, ...HERO_SHADOW },
          isOnBreak && { opacity: 0.6 },
        ]}
      >
        <LinearGradient
          colors={isDark ? ['#11172A', '#18203A'] : ['#FFFFFF', '#FFFBF5']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFillObject}
        />
        <LinearGradient
          colors={[palette.accent.orangeGlow, 'transparent']}
          start={{ x: 1, y: 0 }}
          end={{ x: 0.5, y: 0.5 }}
          style={{ position: 'absolute', top: 0, right: 0, width: 160, height: 160 }}
          pointerEvents="none"
        />
        <View style={{ padding: 18 }}>
          <RNText
            style={{
              fontSize: 11,
              fontWeight: '700',
              letterSpacing: 1.6,
              color: palette.ink.secondary,
              textTransform: 'uppercase',
              marginBottom: 6,
            }}
          >
            {t('home.earnings_today_label', { defaultValue: 'HOY' })}
          </RNText>
          <RNText
            style={{
              fontFamily: 'Inter_800ExtraBold',
              fontSize: 36,
              letterSpacing: -1,
              lineHeight: 40,
              color: palette.ink.primary,
              ...TABULAR,
            }}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {todayEarnings?.amount == null ? '—' : formatCUP(todayEarnings.amount)}
          </RNText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 8, gap: 6 }}>
            {cmp.symbol && cmp.delta !== null && (
              <RNText
                style={{
                  fontSize: 13,
                  fontWeight: '700',
                  color:
                    cmp.color === 'success' ? STATE_SUCCESS :
                    cmp.color === 'warning' ? STATE_WARNING :
                    palette.ink.secondary,
                  ...TABULAR,
                }}
              >
                {cmp.symbol} {Math.abs(cmp.delta)}% {t('home.compare_yesterday', { defaultValue: 'vs ayer' })}
              </RNText>
            )}
            {cmp.symbol && (
              <RNText style={{ fontSize: 13, color: palette.ink.subtle }}>·</RNText>
            )}
            {todayEarnings?.trips != null && (
              <RNText style={{ fontSize: 13, color: palette.ink.secondary, ...TABULAR }}>
                {t('home.trips_count', { count: todayEarnings.trips, defaultValue: '{{count}} viajes' })}
              </RNText>
            )}
          </View>
          {todayEarnings && todayEarnings.amount === null && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <RNText accessibilityRole="alert" style={{ fontSize: 13, color: palette.ink.secondary }}>{t('earnings.amount_unread')}</RNText>
              <Pressable onPress={onRetryEarnings} accessibilityRole="button" accessibilityLabel={t('common.retry')} style={{ minHeight: 44, justifyContent: 'center' }}>
                <RNText style={{ fontSize: 13, fontWeight: '700', color: palette.ink.primary, textDecorationLine: 'underline' }}>{t('common.retry')}</RNText>
              </Pressable>
            </View>
          )}
        </View>
      </View>

      {/* On-break: simplified controls */}
      {isOnBreak ? (
        <>
          <Animated.View style={{ transform: [{ scale: ctaScaleAnim }], marginTop: 12, ...GLOW_CTA }}>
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
                <Ionicons name="play" size={18} color={colors.brand.black} />
                <RNText
                  style={{
                    color: colors.brand.black,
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
              marginTop: 14,
              alignItems: 'center',
              justifyContent: 'center',
              paddingVertical: 14,
              minHeight: 44,
            }}
            accessibilityRole="button"
            accessibilityLabel={t('home.disconnect_full', { defaultValue: 'Desconectar completamente' })}
          >
            <RNText
              style={{
                fontSize: 13,
                color: palette.ink.subtle,
                textDecorationLine: 'underline',
              }}
            >
              {t('home.disconnect_full', { defaultValue: 'Desconectar completamente' })}
            </RNText>
          </Pressable>
        </>
      ) : (
        <>
          {/* Smart suggestion card */}
          {nearestHotspot && (nearestHotspot.liveCount > 0 || nearestHotspot.source === 'popular') && (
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

          {/* Footer: Pausar + Desconectar */}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <Pressable
              onPress={() => { triggerHaptic('light'); onToggleBreak(); }}
              disabled={togglingBreak}
              style={[
                styles.footerAction,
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
                style={{
                  fontSize: 14,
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
                styles.footerAction,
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
                style={{
                  fontSize: 14,
                  fontWeight: '600',
                  color: STATE_DANGER,
                  marginLeft: 6,
                }}
              >
                {toggling
                  ? t('home.disconnecting', { defaultValue: 'Desconectando...' })
                  : t('home.disconnect', { defaultValue: 'Desconectar' })}
              </RNText>
            </Pressable>
          </View>
        </>
      )}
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

function LocationAccuracyAction({ onRetryLocation }: { onRetryLocation?: () => void }) {
  const { t } = useTranslation('driver');
  const [networkUnavailable, setNetworkUnavailable] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const enablingRef = useRef(false);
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
    if (enablingRef.current) return;
    enablingRef.current = true;
    setEnabling(true);
    try {
      await Location.enableNetworkProviderAsync();
      if (mountedRef.current) {
        void refreshProviderStatus();
        onRetryLocation?.();
      }
    } catch {
      // The driver can dismiss the system dialog and keep using GPS.
    } finally {
      enablingRef.current = false;
      if (mountedRef.current) setEnabling(false);
    }
  }

  if (!networkUnavailable) return null;
  return (
    <BannerAction
      label={t('home.location_accuracy_action')}
      hint={t('home.location_accuracy_hint')}
      disabled={enabling}
      onPress={enableAccuracy}
      accent={STATE_DANGER}
    />
  );
}

function BannerAction({ label, hint, disabled, onPress, accent }: {
  label: string;
  hint?: string;
  disabled?: boolean;
  onPress: () => void;
  accent: string;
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
      <RNText
        style={{
          fontSize: 12,
          color: accent,
          fontWeight: '700',
          textDecorationLine: 'underline',
          marginTop: 4,
          opacity: disabled ? 0.5 : 1,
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
        <RNText style={{ fontSize: 13, fontWeight: '600', color: accent }}>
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
            accent={accent}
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
  // Amber on its own tint was 1.89:1 on the light sheet (TG-406). The grey is for the dot only.
  const labelColor =
    variant === 'offline' ? palette.ink.secondary
      : variant === 'break' && palette === cubanLight ? colors.warning.dark
        : dotColor;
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
  footerAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    minHeight: 48,
  },
  disabled: {
    opacity: 0.5,
  },
});
