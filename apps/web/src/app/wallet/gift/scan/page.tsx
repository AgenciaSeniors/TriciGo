'use client';

/**
 * Gift QR scanner (web), TG-18 point 5. Parity with the app's GiftQrScanner
 * (apps/client/src/components/GiftQrScanner.tsx): read a friend's gift QR with
 * the camera and hand the code to the gift page, which resolves the recipient
 * (unknown code and own code are handled there, as in the app).
 *
 * - The camera is allowed only on this path (Permissions-Policy in
 *   next.config.ts). The policy belongs to the document, so this page is
 *   always reached and left with a full page load (plain <a> and
 *   hardNavigate), never with a client-side navigation.
 * - The QR is read with the browser's BarcodeDetector, or with the ZXing
 *   ponyfill where there is none (lib/qrDetector.ts).
 * - A QR that is not a TriciGo gift is reported and the camera keeps reading.
 * - Without a camera, without permission or without a QR reader, the page
 *   says why and offers typing the code on the gift page.
 */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { useAuth } from '@/app/providers';
import { createQrDetector } from '@/lib/qrDetector';
import { giftCodeFromQr } from '@/lib/giftQr';
import { hardNavigate } from '@/lib/hardNavigate';

type ScanState = 'starting' | 'scanning' | 'found' | 'denied' | 'no_camera' | 'camera_error' | 'unsupported';

/** Time between two reads of the video: fast enough to feel instant, light on old phones. */
const SCAN_INTERVAL_MS = 250;

/** HAVE_CURRENT_DATA: the video has a frame to read. */
const HAVE_CURRENT_DATA = 2;

function cameraFailure(err: unknown): ScanState {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'no_camera';
  return 'camera_error';
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

export default function GiftScanPage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  const { isLoading: authLoading, isAuthenticated } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<ScanState>('starting');
  const [notGift, setNotGift] = useState(false);
  // Bumped by "Intentar de nuevo" to start the camera again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Back to the gift page after the login, not here: the login moves on with
    // a client-side navigation, which would keep its camera=() policy.
    if (!authLoading && !isAuthenticated) router.replace('/login?return=/wallet/gift');
  }, [authLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let attached: HTMLVideoElement | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      setState('starting');
      setNotGift(false);
      const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
      if (typeof media?.getUserMedia !== 'function') {
        setState('unsupported');
        return;
      }
      // The reader first: no point asking for the camera if nothing can read it.
      const detector = await createQrDetector();
      if (cancelled) return;
      if (!detector) {
        setState('unsupported');
        return;
      }
      try {
        stream = await media.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch (err) {
        if (!cancelled) setState(cameraFailure(err));
        return;
      }
      if (cancelled) {
        stopStream(stream);
        return;
      }
      // The <video> is always mounted (see below), so it is there even when
      // this attempt started from a failure screen and React has not rendered
      // again yet. If it is missing anyway, say so instead of stopping quietly.
      const video = videoRef.current;
      if (!video) {
        stopStream(stream);
        setState('camera_error');
        return;
      }
      // Safari on iPhone shows the camera inline only for a muted video with playsinline.
      video.muted = true;
      video.setAttribute('playsinline', '');
      video.srcObject = stream;
      attached = video;
      try {
        await video.play();
      } catch {
        /* autoplay of a muted inline video is allowed; frames arrive anyway */
      }
      if (cancelled) return;
      setState('scanning');

      const tick = async () => {
        if (cancelled) return;
        if (video.readyState >= HAVE_CURRENT_DATA) {
          try {
            const values = await detector.detect(video);
            if (cancelled) return;
            for (const value of values) {
              const code = giftCodeFromQr(value);
              if (code) {
                cancelled = true;
                stopStream(stream);
                setState('found');
                hardNavigate(`/wallet/gift?code=${encodeURIComponent(code)}`);
                return;
              }
            }
            if (values.length > 0) setNotGift(true);
          } catch {
            /* a frame that cannot be read: try the next one */
          }
        }
        timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
      };
      void tick();
    };
    void run();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stopStream(stream);
      if (attached) attached.srcObject = null;
    };
  }, [isAuthenticated, attempt]);

  const failure =
    state === 'denied'
      ? t('gift.scan_denied', { defaultValue: 'No diste permiso para usar la cámara. Puedes permitirla en los ajustes del navegador o escribir el código de tu amigo.' })
      : state === 'no_camera'
        ? t('gift.scan_no_camera', { defaultValue: 'No encontramos una cámara en este dispositivo. Escribe el código de tu amigo.' })
        : state === 'camera_error'
          ? t('gift.scan_camera_error', { defaultValue: 'No pudimos abrir la cámara. Cierra otras apps que la estén usando e inténtalo de nuevo.' })
          : state === 'unsupported'
            ? t('gift.scan_unsupported', { defaultValue: 'Este navegador no puede leer códigos QR. Escribe el código de tu amigo.' })
            : null;
  const showFrame = state === 'starting' || state === 'scanning' || state === 'found';

  const outlineButton: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: '0.75rem', padding: '0.7rem', borderRadius: '0.6rem', textAlign: 'center',
    border: '1px solid var(--primary)', background: 'var(--bg-page)', color: 'var(--primary-text, var(--primary))',
    fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer', textDecoration: 'none', boxSizing: 'border-box',
  };

  return (
    <main className="page-main">
      <div className="page-container" style={{ maxWidth: 520 }}>
        <a href="/wallet/gift" style={{ color: 'var(--primary-text, var(--primary))', textDecoration: 'none', fontSize: '0.875rem' }}>
          &larr; {t('back', { ns: 'common', defaultValue: 'Volver' })}
        </a>
        <h1 style={{ fontSize: 'clamp(1.4rem,4vw,1.9rem)', fontWeight: 800, margin: '1rem 0 1rem' }}>
          {t('gift.scan_title', { defaultValue: 'Escanear el QR de un regalo' })}
        </h1>

        {/* The camera view stays mounted in every state, failures included: a
            retry asks for the camera at once, and a camera that answers before
            React renders again must still find the <video> to play into. A
            failure is shown on top of it, as the app's scanner does. */}
        <div style={{ position: 'relative', width: '100%', aspectRatio: '1 / 1', borderRadius: '1rem', overflow: 'hidden', background: '#000' }}>
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            aria-label={t('gift.scan_video_label', { defaultValue: 'Vista de la cámara' })}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
          {showFrame ? (
            <div aria-hidden="true" style={{ position: 'absolute', inset: '15%', border: '3px solid #FF4D00', borderRadius: '1.25rem' }} />
          ) : null}
          {failure ? (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.9rem', padding: '1.5rem', background: '#0a0a0a', color: '#fff', textAlign: 'center' }}>
              <svg aria-hidden="true" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
              <p role="alert" style={{ margin: 0, fontSize: '0.95rem', lineHeight: 1.5, maxWidth: '26rem' }}>{failure}</p>
              {state !== 'unsupported' ? (
                <button type="button" onClick={() => setAttempt((n) => n + 1)}
                  style={{ padding: '0.65rem 1.2rem', borderRadius: '0.6rem', border: '1px solid #fff', background: 'transparent', color: '#fff', fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer' }}>
                  {t('gift.scan_retry', { defaultValue: 'Intentar de nuevo' })}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div aria-live="polite" style={{ margin: '0.85rem 0 0', fontSize: '0.9rem', textAlign: 'center' }}>
          {state === 'starting' ? (
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{t('gift.scan_starting', { defaultValue: 'Abriendo la cámara…' })}</p>
          ) : state === 'scanning' ? (
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{t('gift.scan_hint', { defaultValue: 'Apunta la cámara al código QR de tu amigo.' })}</p>
          ) : state === 'found' ? (
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{t('gift.scan_found', { defaultValue: 'Código leído. Abriendo el regalo…' })}</p>
          ) : null}
        </div>

        {state === 'scanning' && notGift ? (
          <p role="alert" style={{ margin: '0.6rem 0 0', fontSize: '0.85rem', textAlign: 'center', color: 'var(--error, #dc2626)' }}>
            {t('gift.scan_not_gift', { defaultValue: 'Ese QR no es un código de regalo de TriciGo. Prueba con otro.' })}
          </p>
        ) : null}

        {state !== 'found' ? (
          <a href="/wallet/gift" style={outlineButton}>
            {t('gift.scan_type_code', { defaultValue: 'Escribir el código' })}
          </a>
        ) : null}
      </div>
    </main>
  );
}
