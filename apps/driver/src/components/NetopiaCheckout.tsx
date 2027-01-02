/**
 * NetopiaCheckout — in-app payment WebView for NETOPIA card payments, routed
 * through the VPS CONNECT proxy (webview-proxy native module) so NETOPIA's
 * edge sees the clean VPS IP instead of the user's (possibly reputation-
 * flagged, e.g. Cuban ETECSA) IP that otherwise gets a Google Cloud Armor 403
 * on the hosted card page. TLS passthrough → the VPS never sees the card →
 * stays PCI SAQ-A. NEVER enable SSL-bump on the proxy.
 *
 * DUPLICATE across apps/client + apps/driver — the two copies MUST stay
 * byte-identical (enforced by scripts/check-netopia-checkout-sync.mjs).
 * (Per-app because the webview-proxy native module is app-local and
 * packages/ui doesn't depend on react-native-webview.)
 *
 * Usage:
 *   const { present, checkoutElement } = useNetopiaCheckout();
 *   ...
 *   await present({ account: userId, url: redirectUrl, returnUrlBase: RETURN_URL_BASE, intentId, amountUsd });
 *   ...
 *   return (<>{...screen}{checkoutElement}</>);
 *
 * present() resolves when the hosted page redirects back to the return URL
 * (success path) or the user closes the sheet. The caller ALWAYS polls the
 * intent afterwards (the DB is the source of truth) — exactly like the
 * WebBrowser flow it replaces. The one exception is 'abandoned': another
 * account signed in, or the screen that asked for the payment is gone. The page
 * is closed, or never opens, and the caller says nothing more of that payment.
 * The server follows it on its own.
 *
 * Fallback (additive, low-risk): when the proxy can't/shouldn't be used —
 * flag `netopia_proxy_enabled` off, iOS < 17 (no WKWebsiteDataStore
 * proxyConfigurations), or setProxyOverride throws — present() transparently
 * falls back to WebBrowser.openAuthSessionAsync, the EXACT pre-existing
 * behavior. With the flag off, this component changes nothing.
 *
 * UI: a trust-forward dark checkout chrome (the WebView itself renders
 * NETOPIA's hosted card page, which we cannot restyle). Header conveys
 * security (shield + lock + "3-D Secure"), an optional amount chip shows the
 * recharge amount (the net the user selected; NETOPIA's page shows the total
 * incl. fee), a branded loading state covers the first load + the
 * 3-D Secure handoff, and a visible error/recovery state replaces the old
 * silent browser fallback. Colors/icons from @tricigo/theme + Ionicons.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { PlainText as Text } from '@tricigo/ui/PlainText';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { paymentService } from '@tricigo/api';
import { colors, cubanDark } from '@tricigo/theme';
import { triggerHaptic } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import WebViewProxy from '../../modules/webview-proxy';

type PresentArgs = {
  /** Who started the payment, read before asking the server for it: somebody else can sign in while it answers. */
  account: string;
  url: string;
  returnUrlBase: string;
  intentId: string;
  /** Optional: the recharge amount (net USD) to surface as a trust chip. */
  amountUsd?: number;
  /** Fired the instant the payment surface (the in-app WebView modal OR the
   *  browser fallback) is about to appear. Lets the caller drop its own
   *  "preparing payment" overlay exactly at the handoff — no blank gap before,
   *  no flash after. */
  onOpen?: () => void;
};
type Outcome = 'returned' | 'closed' | 'abandoned';

const APP_SCHEMES = ['tricigo://', 'tricigo-driver://'];

// Checkout chrome palette (dark, brand-aligned). Sourced from @tricigo/theme
// so it tracks the brand tokens (Go Orange #FF4D00, dark surfaces).
const PALETTE = {
  bg: cubanDark.bg.paper,
  header: cubanDark.bg.elev1,
  orange: colors.brand.orange,
  orangeSoft: 'rgba(255,77,0,0.14)',
  orangeBorder: 'rgba(255,77,0,0.35)',
  textPrimary: cubanDark.ink.primary,
  textSecondary: cubanDark.ink.secondary,
  textMuted: cubanDark.ink.subtle,
  borderSubtle: 'rgba(255,255,255,0.07)',
  chipBg: 'rgba(255,255,255,0.06)',
  success: colors.success.DEFAULT,
  error: colors.error.DEFAULT,
  errorSoft: 'rgba(239,68,68,0.14)',
};

/**
 * Android gives a window the clock icons the app has the moment it opens, and never asks again (React Native's
 * ReactModalHostView): over these dark windows they have to be white before. An iPhone changes them at any time.
 */
const CLOCK_FIRST_MS = Platform.OS === 'android' ? 50 : 0;
const WhiteClock = () => <StatusBar barStyle="light-content" />;

/** The header and the footer grow up to 200 %. At the 310 % of an iPhone they left 36 points for the error between them. */
const BAR_TEXT = { maxFontSizeMultiplier: 2 } as const;

function iosMajorVersion(): number {
  if (Platform.OS !== 'ios') return 0;
  return parseInt(String(Platform.Version).split('.')[0] ?? '0', 10) || 0;
}

// USD with thousands separators (Hermes-safe — no Intl dependency). Keeps cents
// only when the amount isn't a whole dollar, so it never misrepresents the value.
function fmtUsd(n: number): string {
  const fixed = Number.isInteger(n) ? String(n) : n.toFixed(2);
  const dot = fixed.indexOf('.');
  const intPart = dot === -1 ? fixed : fixed.slice(0, dot);
  const decPart = dot === -1 ? '' : fixed.slice(dot + 1);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${decPart ? `${grouped}.${decPart}` : grouped}`;
}

export function useNetopiaCheckout(formatAmount: (amount: number) => string = fmtUsd) {
  const { t } = useTranslation('common');
  const [active, setActive] = useState<{
    url: string;
    username: string;
    password: string;
    amountUsd?: number;
    account?: string;
  } | null>(null);
  // Presentational state for the checkout chrome (does not affect payment flow).
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // Track 2b: distinguish "no internet" from "couldn't reach the payment
  // service" so the error card gives the user the right next step.
  const [errorKind, setErrorKind] = useState<'offline' | 'connect'>('connect');
  const [progress, setProgress] = useState(0);
  /** From before the window opens until it closes. */
  const [whiteClock, setWhiteClock] = useState(false);
  const webRef = useRef<WebView>(null);
  const insets = useSafeAreaInsets();
  const resolverRef = useRef<((o: Outcome) => void) | null>(null);
  const returnBaseRef = useRef<string>('');
  const argsRef = useRef<PresentArgs | null>(null);
  const settledRef = useRef(false);
  // Track 4b: a 2nd CONNECT proxy to retry ONCE before the browser fallback.
  // Null unless a fallback host is configured (dormant by default). The
  // ephemeral token authenticates to both proxies (same hmac_secret).
  const fallbackRef = useRef<{ host: string; port: number; user: string | null; pass: string | null } | null>(null);
  const triedFallbackRef = useRef(false);
  // The page belongs to the account that asked for it, and to the screen (TG-493).
  const account = useAuthStore((s) => s.user?.id);
  const mountedRef = useRef(false);
  const isStill = (id: string) => mountedRef.current && useAuthStore.getState().user?.id === id;
  /** The attempt whose browser is open. */
  const browserOpenRef = useRef<number | null>(null);
  // Each present() is an attempt. What an earlier one was still waiting for (the proxy, the browser) can end after another
  // account opened its own: it touches nothing of that one.
  const attemptRef = useRef(0);

  const settle = useCallback((o: Outcome) => {
    if (settledRef.current) return;
    settledRef.current = true;
    WebViewProxy.clearProxyOverride().catch(() => {});
    setActive(null);
    setWhiteClock(false);
    const r = resolverRef.current;
    resolverRef.current = null;
    r?.(o);
  }, []);

  // The page goes away, whether it was open, in the browser or still being
  // prepared (present() asks again after each wait).
  const abandon = useCallback(() => {
    prewarmRef.current = null;
    if (browserOpenRef.current !== null) {
      try {
        WebBrowser.dismissAuthSession();
      } catch {
        /* not on every Android: that browser closes when its app comes back */
      }
    }
    if (resolverRef.current) settle('abandoned');
  }, [settle]);

  // The screen is gone. Without a payment open, the process-wide Android proxy
  // override is dropped all the same, so it can't leak into other WebViews.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abandon();
      WebViewProxy.clearProxyOverride().catch(() => {});
    };
  }, [abandon]);

  // Another account signed in.
  const accountRef = useRef(account);
  useEffect(() => {
    if (accountRef.current === account) return;
    accountRef.current = account;
    abandon();
  }, [account, abandon]);

  const openBrowser = useCallback(
    async (attempt: number, { account: owner, url, returnUrlBase, intentId }: PresentArgs): Promise<Outcome> => {
      const dismissUrl = `${returnUrlBase}?intent=${encodeURIComponent(intentId)}`;
      browserOpenRef.current = attempt;
      try {
        const res = await WebBrowser.openAuthSessionAsync(url, dismissUrl);
        if (!isStill(owner)) return 'abandoned';
        return res.type === 'success' ? 'returned' : 'closed';
      } finally {
        if (browserOpenRef.current === attempt) browserOpenRef.current = null;
      }
    },
    [],
  );

  // Universal recovery: the proxied page failed to load (a proxy 407 the WebView
  // couldn't answer, squid down, TLS error, or a flagged-IP fallthrough). Don't
  // strand the user on a broken page — clear the proxy and retry THIS checkout
  // in the system browser, resolving present() with that outcome. The caller
  // still polls the intent afterwards (DB is the source of truth).
  const handleLoadFailure = useCallback(async () => {
    if (settledRef.current) return;
    settledRef.current = true;
    const resolve = resolverRef.current;
    resolverRef.current = null;
    const attempt = attemptRef.current;
    const args = argsRef.current;
    setActive(null);  // before the wait: after it, the page can be the one of another attempt
    setWhiteClock(false);
    await WebViewProxy.clearProxyOverride().catch(() => {});
    let outcome: Outcome = args && isStill(args.account) && attemptRef.current === attempt ? 'closed' : 'abandoned';
    if (args && outcome === 'closed') {
      try {
        outcome = await openBrowser(attempt, args);
      } catch {
        /* swallow — the caller polls the intent regardless */
      }
    }
    resolve?.(outcome);
  }, [openBrowser]);

  // Resolve the proxy config + mint the ephemeral token — the two slow,
  // EF-bound steps. Factored out so prewarm() can run them in parallel with the
  // recharge-intent creation, hiding their latency.
  const resolveProxyCreds = useCallback(async (): Promise<
    | { ok: false }
    | {
        ok: true;
        host: string;
        port: number;
        user: string | null;
        pass: string | null;
        hostFallback: string;
        portFallback: number;
      }
  > => {
    let cfg: {
      enabled: boolean;
      host: string;
      port: number;
      hostFallback?: string;
      portFallback?: number;
    } = { enabled: false, host: '', port: 0 };
    try {
      cfg = await paymentService.getNetopiaProxyConfig();
    } catch {
      /* default: proxy off → fall back */
    }
    const platformSupportsProxy =
      Platform.OS === 'android' || (Platform.OS === 'ios' && iosMajorVersion() >= 17);
    if (!cfg.enabled || !cfg.host || !cfg.port || !platformSupportsProxy) {
      return { ok: false };
    }
    // Auth creds come ONLY from the short-lived ephemeral mint EF (the static
    // platform_config cred was removed — it was client-readable). If minting
    // fails, proceed without creds; the WebView's onError recovers to the browser.
    let host = cfg.host;
    let port = cfg.port;
    let user: string | null = null;
    let pass: string | null = null;
    try {
      const eph = await paymentService.mintNetopiaProxyCredential();
      if (eph?.username && eph.password) {
        host = eph.host || host;
        port = eph.port || port;
        user = eph.username;
        pass = eph.password;
      }
    } catch {
      /* no creds → proceed; onError recovers if the proxy refuses */
    }
    return {
      ok: true,
      host,
      port,
      user,
      pass,
      hostFallback: cfg.hostFallback ?? '',
      portFallback: cfg.portFallback ?? 0,
    };
  }, []);

  // PERF: pre-resolve the proxy config + mint the token in the background so it
  // OVERLAPS createRechargeIntent (both are slow EF round-trips that otherwise
  // run back-to-back, ~1.5s wasted). Call sites kick this off via Promise.all
  // with the intent creation; present() then picks up the result and opens the
  // WebView without waiting on the mint. Never throws (a failed prewarm just
  // makes present() resolve it inline). Does NOT set the process-wide proxy
  // (that stays in present(), cleared by settle/unmount) so an abandoned prewarm
  // can't leak it.
  const prewarmRef = useRef<Awaited<ReturnType<typeof resolveProxyCreds>> | null>(null);
  const prewarm = useCallback(async () => {
    const id = useAuthStore.getState().user?.id;
    const setup = await resolveProxyCreds().catch(() => null);
    // Asked for by an account that is gone: the one of now has its own.
    if (id && isStill(id)) prewarmRef.current = setup;
  }, [resolveProxyCreds]);

  const present = useCallback(
    async (args: PresentArgs): Promise<Outcome> => {
      const { account: owner, url, returnUrlBase, amountUsd, onOpen } = args;
      if (!isStill(owner)) return 'abandoned';
      const attempt = ++attemptRef.current;
      const isMine = () => isStill(owner) && attemptRef.current === attempt;
      // Use the prewarmed result if a call site kicked it off in parallel with
      // the intent creation; otherwise resolve it inline now.
      const setup = prewarmRef.current ?? (await resolveProxyCreds());
      prewarmRef.current = null;
      if (!isMine()) return 'abandoned';

      if (!setup.ok) {
        setWhiteClock(false);  // of an attempt that another account left half way
        onOpen?.();
        return openBrowser(attempt, args);
      }

      // Set the process-wide proxy BEFORE mounting the WebView so the first
      // request goes through the tunnel (no un-proxied 403 flash). iOS applies
      // the creds on the ProxyConfiguration here. On Android ProxyController has
      // no creds API, so the WebView answers the proxy 407 via the
      // basicAuthCredential prop below (device-verified to work, 2026-06-27).
      // If the tunnel still fails, onError on the WebView recovers to the browser.
      setWhiteClock(true);
      try {
        await WebViewProxy.setProxyOverride(setup.host, setup.port, setup.user, setup.pass);
      } catch {
        // Could not set the proxy → don't load un-proxied (a flagged IP would
        // 403); fall back to the system browser instead.
        if (attemptRef.current === attempt) setWhiteClock(false);
        if (!isMine()) return 'abandoned';
        onOpen?.();
        return openBrowser(attempt, args);
      }
      const isGone = () => {
        if (isMine()) return false;
        // With another attempt after this one, the proxy is the one of that attempt.
        if (attemptRef.current === attempt) {
          WebViewProxy.clearProxyOverride().catch(() => {});
          setWhiteClock(false);
        }
        return true;
      };
      if (isGone()) return 'abandoned';
      if (CLOCK_FIRST_MS) {
        await new Promise((done) => setTimeout(done, CLOCK_FIRST_MS));
        if (isGone()) return 'abandoned';
      }

      returnBaseRef.current = returnUrlBase;
      argsRef.current = args;
      settledRef.current = false;
      // Track 4b: arm the fallback proxy (dormant unless configured). Reused
      // creds — the ephemeral token authenticates to both proxy hosts.
      fallbackRef.current =
        setup.hostFallback && setup.portFallback
          ? { host: setup.hostFallback, port: setup.portFallback, user: setup.user, pass: setup.pass }
          : null;
      triedFallbackRef.current = false;
      return new Promise<Outcome>((resolve) => {
        resolverRef.current = resolve;
        setLoading(true);
        setError(false);
        setProgress(0);
        // The checkout modal (with its own loading overlay) is about to mount —
        // signal the caller to drop its "preparing payment" overlay so the two
        // hand off seamlessly (both show the same loader).
        onOpen?.();
        setActive({ url, username: setup.user ?? '', password: setup.pass ?? '', amountUsd, account: owner });
      });
    },
    [openBrowser, resolveProxyCreds],
  );

  const isReturnUrl = useCallback((u: string): boolean => {
    if (!u) return false;
    return (
      (returnBaseRef.current.length > 0 && u.startsWith(returnBaseRef.current)) ||
      APP_SCHEMES.some((s) => u.startsWith(s))
    );
  }, []);

  // Primary interception: stop the WebView from actually loading the return
  // URL (it may be a custom scheme the WebView can't resolve) and settle.
  const onShouldStart = useCallback(
    (req: { url: string }): boolean => {
      if (isReturnUrl(req.url)) {
        settle('returned');
        return false;
      }
      return true;
    },
    [isReturnUrl, settle],
  );

  // Backup: some redirects only surface here.
  const onNav = useCallback(
    (nav: WebViewNavigation) => {
      if (isReturnUrl(nav.url)) settle('returned');
    },
    [isReturnUrl, settle],
  );

  // Retry THIS checkout in-place (reload through the same proxy) after a load error.
  const retry = useCallback(() => {
    if (settledRef.current) return;
    triggerHaptic('light');
    setError(false);
    setLoading(true);
    setProgress(0);
    webRef.current?.reload();
  }, []);

  // Explicit "open in the system browser" recovery from the error state.
  const openInBrowser = useCallback(() => {
    void handleLoadFailure();
  }, [handleLoadFailure]);

  // Closing mid-payment (the page is up, the user may be entering their card)
  // should confirm; during loading/error there's nothing to lose, close directly.
  const requestClose = useCallback(() => {
    const asked = resolverRef.current;
    if (!loading && !error) {
      Alert.alert(
        t('checkout.cancel_title', { defaultValue: 'Cancelar el pago' }),
        t('checkout.cancel_body', { defaultValue: 'Si sales ahora, la recarga no se completará.' }),
        [
          { text: t('checkout.keep_paying', { defaultValue: 'Seguir pagando' }), style: 'cancel' },
          {
            text: t('checkout.cancel_confirm', { defaultValue: 'Cancelar pago' }),
            style: 'destructive',
            // The question can outlive its payment: then it closes nothing.
            onPress: () => { if (resolverRef.current === asked) settle('closed'); },
          },
        ],
      );
    } else {
      settle('closed');
    }
  }, [loading, error, settle, t]);

  const payment = active && active.account === account ? (
    <Modal
      visible
      animationType="slide"
      onRequestClose={requestClose}
      statusBarTranslucent
    >
      <View style={styles.root}>
        {/* Header — trust anchor */}
        <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
          <View style={styles.brandRow}>
            <View style={styles.shieldBadge}>
              <Ionicons name="shield-checkmark" size={20} color={PALETTE.orange} />
            </View>
            <View style={styles.headerText}>
              <Text {...BAR_TEXT} style={styles.title}>{t('checkout.secure_title', { defaultValue: 'Pago seguro' })}</Text>
              <View style={styles.subtitleRow}>
                <Ionicons name="lock-closed" size={11} color={PALETTE.textSecondary} />
                <Text {...BAR_TEXT} style={styles.subtitle}>
                  {t('checkout.protected_by', { defaultValue: 'Protegido por NETOPIA · 3-D Secure' })}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={requestClose}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel={t('checkout.close_a11y', { defaultValue: 'Cerrar pago' })}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={22} color={PALETTE.textPrimary} />
            </TouchableOpacity>
          </View>
          <View style={styles.trustStrip}>
            <View style={styles.trustItem}>
              <Ionicons name="lock-closed" size={12} color={PALETTE.success} />
              <Text {...BAR_TEXT} style={styles.trustText}>{t('checkout.encrypted', { defaultValue: 'Conexión cifrada' })}</Text>
            </View>
            {typeof active.amountUsd === 'number' && active.amountUsd > 0 ? (
              <View style={styles.amountChip}>
                <Ionicons name="card" size={12} color={PALETTE.orange} />
                {/* One text: as two that could wrap, rounding put them on two lines with room to spare. The amount never breaks. */}
                <Text {...BAR_TEXT} style={styles.amountChipText}>
                  {`${t('checkout.amount_label', { defaultValue: 'Recarga' })} `}
                  <Text style={styles.amountChipValue}>{formatAmount(active.amountUsd).replace(/ /g, '\u00A0')}</Text>
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* In-page navigation progress (e.g. the 3-D Secure redirect) */}
        {!loading && !error && progress > 0 && progress < 1 ? (
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
        ) : null}

        {/* Payment WebView */}
        <View style={styles.webWrap}>
          <WebView
            ref={webRef}
            source={{ uri: active.url }}
            style={styles.web}
            // Android can't carry proxy creds in ProxyController; this answers
            // the proxy 407 via onReceivedHttpAuthRequest (device-verified to
            // work, 2026-06-27). iOS uses the ProxyConfiguration creds, so this
            // is only wired on Android.
            basicAuthCredential={
              Platform.OS === 'android' && active.username
                ? { username: active.username, password: active.password }
                : undefined
            }
            onShouldStartLoadWithRequest={onShouldStart}
            onNavigationStateChange={onNav}
            onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
            onLoadEnd={() => setLoading(false)}
            // A failed main-frame load (proxy 407, squid down, TLS, flagged
            // fallthrough) → show the recovery state instead of a dead page.
            // Ignore explicit sub-frame failures (e.g. a 3-D Secure iframe
            // hiccup) so they don't take over a still-functional page. (Cast:
            // isMainFrame isn't in the RN type; absent → treated as main frame.)
            onError={({ nativeEvent }) => {
              if ((nativeEvent as { isMainFrame?: boolean }).isMainFrame === false) return;
              // Track 4b: retry ONCE through the fallback proxy before surfacing
              // the error (dormant unless a fallback host is configured). The
              // browser fallback (openInBrowser / handleLoadFailure) is unchanged.
              const fb = fallbackRef.current;
              if (fb && !triedFallbackRef.current) {
                triedFallbackRef.current = true;
                setError(false);
                setLoading(true);
                setProgress(0);
                const attempt = attemptRef.current;
                WebViewProxy.setProxyOverride(fb.host, fb.port, fb.user, fb.pass)
                  .then(() => { if (attemptRef.current === attempt) webRef.current?.reload(); })
                  .catch(() => { if (attemptRef.current === attempt) { setLoading(false); setError(true); } });
                return;
              }
              // Track 2b: classify so the error card gives the right next step.
              const desc = String((nativeEvent as { description?: string }).description ?? '').toLowerCase();
              const code = Number((nativeEvent as { code?: number }).code ?? 0);
              const offline =
                code === -1009 ||
                /internet_disconnected|not connected to the internet|err_internet|err_address_unreachable|err_name_not_resolved/.test(desc);
              setErrorKind(offline ? 'offline' : 'connect');
              setLoading(false);
              setError(true);
            }}
            javaScriptEnabled
            domStorageEnabled
            setSupportMultipleWindows={false}
          />

          {/* Branded loading state (first load + 3-D Secure handoff) */}
          {loading && !error ? (
            <Cover>
              <View
                accessible
                accessibilityLabel={t('checkout.connecting_a11y', { defaultValue: 'Conectando con el pago seguro' })}
              >
                <PaymentLoadingCard
                  title={t('checkout.connecting_title', { defaultValue: 'Conectando con el pago seguro…' })}
                  subtitle={t('checkout.connecting_hint', {
                    defaultValue: 'Esto puede tardar unos segundos. No cierres esta pantalla.',
                  })}
                />
              </View>
            </Cover>
          ) : null}

          {/* Visible error + recovery (replaces the old silent browser jump) */}
          {error ? (
            <Cover>
              <View style={styles.overlayCard} accessibilityLiveRegion="polite" accessibilityRole="alert">
                <View style={styles.errIcon}>
                  <Ionicons name="cloud-offline-outline" size={30} color={PALETTE.error} />
                </View>
                <Text style={styles.overlayTitle}>
                  {errorKind === 'offline'
                    ? t('checkout.offline_title', { defaultValue: 'Sin conexión a internet' })
                    : t('checkout.connect_failed_title', { defaultValue: 'No pudimos conectar con el pago' })}
                </Text>
                <Text style={styles.overlaySub}>
                  {errorKind === 'offline'
                    ? t('checkout.offline_body', { defaultValue: 'Revisa tu conexión a internet e intenta de nuevo.' })
                    : t('checkout.connect_failed_body', {
                        defaultValue: 'El servicio de pago no respondió. Reintenta o abre en el navegador.',
                      })}
                </Text>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={retry}
                  accessibilityRole="button"
                  accessibilityLabel={t('checkout.retry_a11y', { defaultValue: 'Reintentar el pago' })}
                >
                  <Text style={styles.primaryBtnText}>{t('retry', { defaultValue: 'Reintentar' })}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={openInBrowser}
                  accessibilityRole="button"
                  accessibilityLabel={t('checkout.open_browser_a11y', { defaultValue: 'Abrir el pago en el navegador' })}
                >
                  <Text style={styles.secondaryBtnText}>{t('checkout.open_browser', { defaultValue: 'Abrir en el navegador' })}</Text>
                </TouchableOpacity>
              </View>
            </Cover>
          ) : null}
        </View>

        {/* Footer trust line */}
        <View style={[styles.footer, { paddingBottom: insets.bottom + 10 }]}>
          <Ionicons name="shield-checkmark-outline" size={12} color={PALETTE.textMuted} />
          <Text {...BAR_TEXT} style={styles.footerText}>
            {t('checkout.card_data_footer', { defaultValue: 'Tus datos de tarjeta nunca pasan por TriciGo' })}
          </Text>
        </View>
      </View>
    </Modal>
  ) : null;
  const checkoutElement = whiteClock || payment ? (
    <>
      <WhiteClock />
      {payment}
    </>
  ) : null;

  return { present, prewarm, checkoutElement };
}

/**
 * The inner loading card (lock ring + spinner + copy). Shared by the in-app
 * checkout's first-load overlay and the standalone PaymentLoadingOverlay so the
 * "preparing payment" gap and the WebView load show the EXACT same loader.
 */
function PaymentLoadingCard({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={styles.overlayCard}>
      <View style={styles.loaderRing}>
        <Ionicons name="lock-closed" size={26} color={PALETTE.orange} />
      </View>
      <ActivityIndicator size="small" color={PALETTE.orange} style={styles.loaderSpinner} />
      <Text style={styles.overlayTitle}>{title}</Text>
      <Text style={styles.overlaySub}>{subtitle}</Text>
    </View>
  );
}

/**
 * What covers the page of the payment: waiting for it, or its error. Between the header and the footer it does not fit
 * on a small phone with large text: it was drawn over both, and "Abrir en el navegador" could not be reached.
 */
function Cover({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView style={styles.cover} contentContainerStyle={styles.coverContent} alwaysBounceVertical={false}>
      {children}
    </ScrollView>
  );
}

/**
 * Standalone full-screen "redirecting to secure payment" overlay. Render it from
 * the recharge handler while createRechargeIntent + the proxy prewarm are in
 * flight (the ~1.5–3s gap before the payment surface appears) so the screen
 * never goes blank. Hide it via the present() onOpen callback at the exact
 * moment the checkout modal mounts / the browser opens — same dark chrome as the
 * in-app checkout, so the handoff is seamless.
 */
export function PaymentLoadingOverlay({
  visible,
  title: titleProp,
  subtitle: subtitleProp,
}: {
  visible: boolean;
  title?: string;
  subtitle?: string;
}) {
  const { t } = useTranslation('common');
  const title = titleProp ?? t('checkout.connecting_title', { defaultValue: 'Conectando con el pago seguro…' });
  const subtitle =
    subtitleProp ??
    t('checkout.connecting_hint', { defaultValue: 'Esto puede tardar unos segundos. No cierres esta pantalla.' });
  const [clockIsWhite, setClockIsWhite] = useState(!CLOCK_FIRST_MS);
  useEffect(() => {
    if (!visible || !CLOCK_FIRST_MS) return;
    const timer = setTimeout(() => setClockIsWhite(true), CLOCK_FIRST_MS);
    return () => { clearTimeout(timer); setClockIsWhite(false); };
  }, [visible]);
  return (
    <>
      {visible ? <WhiteClock /> : null}
      <Modal visible={visible && clockIsWhite} transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
        <View style={styles.overlay} accessible accessibilityLabel={title}>
          <PaymentLoadingCard title={title} subtitle={subtitle} />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: PALETTE.bg },
  header: {
    backgroundColor: PALETTE.header,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: PALETTE.borderSubtle,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center' },
  shieldBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: PALETTE.orangeSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  headerText: { flex: 1 },
  title: { color: PALETTE.textPrimary, fontSize: 17, fontWeight: '700', letterSpacing: -0.2 },
  subtitleRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 5 },
  subtitle: { color: PALETTE.textSecondary, fontSize: 12 },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: PALETTE.chipBg,
    marginLeft: 8,
  },
  trustStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  trustItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trustText: { color: PALETTE.textSecondary, fontSize: 12, fontWeight: '500' },
  amountChip: {
    flexDirection: 'row',
    maxWidth: '100%',
    alignItems: 'center',
    gap: 6,
    backgroundColor: PALETTE.orangeSoft,
    borderColor: PALETTE.orangeBorder,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  amountChipText: { flexShrink: 1, color: PALETTE.textSecondary, fontSize: 11, fontWeight: '500' },
  amountChipValue: { color: PALETTE.orange, fontSize: 13, fontWeight: '800' },
  progressTrack: { height: 2.5, backgroundColor: PALETTE.borderSubtle },
  progressFill: { height: 2.5, backgroundColor: PALETTE.orange },
  webWrap: { flex: 1, backgroundColor: '#fff' },
  web: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: PALETTE.bg,
    paddingHorizontal: 32,
  },
  cover: { ...StyleSheet.absoluteFillObject, backgroundColor: PALETTE.bg },
  coverContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingVertical: 16 },
  overlayCard: { alignItems: 'center', maxWidth: 320 },
  loaderRing: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: PALETTE.orangeSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loaderSpinner: { marginTop: 16 },
  errIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: PALETTE.errorSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayTitle: {
    color: PALETTE.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 18,
  },
  overlaySub: {
    color: PALETTE.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  primaryBtn: {
    backgroundColor: PALETTE.orange,
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 14,
    marginTop: 24,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
  },
  primaryBtnText: { color: colors.neutral[950], fontSize: 15, fontWeight: '700', textAlign: 'center' },
  secondaryBtn: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    marginTop: 8,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  secondaryBtnText: { color: PALETTE.textSecondary, fontSize: 14, fontWeight: '600', textAlign: 'center' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: PALETTE.header,
    paddingTop: 10,
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: PALETTE.borderSubtle,
  },
  footerText: { color: colors.neutral[400], fontSize: 12 },
});
