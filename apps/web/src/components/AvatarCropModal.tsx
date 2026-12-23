'use client';

// The square of a photo that becomes the avatar. The same 384 × 384 JPEG as the
// app (apps/client/src/components/AvatarCropModal.tsx), some 40 KB whatever the
// size of the photo.
//
// It used to be a black screen for the mouse: no focus, no Escape, no way to
// move the photo with a keyboard, two fingers made it jump, the zoom left the
// face to one side, and a file the browser cannot open (an iPhone's HEIC) was
// an empty square with a "Listo" that did nothing (TG-17).

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@tricigo/i18n/web';
import { FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import styles from '@/components/ui/ui.module.css';
import { cropSquare, insidePhoto, MAX_ZOOM, MIN_ZOOM, movePhoto, photoBox, WHOLE_PHOTO, type CropView, type PhotoSize } from '@/lib/photoCrop';
import { useModalFocus } from '@/lib/useModalFocus';

const OUTPUT_SIZE = 384;
const OUTPUT_QUALITY = 0.7;

/** How much of the frame an arrow key moves the photo. */
const KEY_STEP = 0.05;
const ARROWS: Partial<Record<string, { x: number; y: number }>> = {
  ArrowLeft: { x: -KEY_STEP, y: 0 },
  ArrowRight: { x: KEY_STEP, y: 0 },
  ArrowUp: { x: 0, y: -KEY_STEP },
  ArrowDown: { x: 0, y: KEY_STEP },
};
/** A finger that moved less than this, in pixels, tapped. */
const TAP_SLOP = 6;

type Fingers = Map<number, { x: number; y: number }>;

/** The middle of the fingers on the photo, and how far apart they are. */
function grip(fingers: Fingers) {
  const [a, b] = [...fingers.values()];
  if (!a) return { x: 0, y: 0, spread: 0 };
  if (!b) return { ...a, spread: 0 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
}

interface AvatarCropModalProps {
  /** Object URL of the picked file. */
  imageUrl: string;
  onCancel: () => void;
  /** The file is not a photo this browser can open. */
  onUnreadable: () => void;
  /** Saves the JPEG. If it fails, the dialog stays open to try again. */
  onConfirm: (blob: Blob) => Promise<void>;
}

export function AvatarCropModal({ imageUrl, onCancel, onUnreadable, onConfirm }: AvatarCropModalProps) {
  const { t } = useTranslation('web');
  const titleId = useId();
  const hintId = useId();
  const zoomId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [photo, setPhoto] = useState<PhotoSize | null>(null);
  const [view, setView] = useState<CropView>(WHOLE_PHOTO);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const fingers = useRef<Fingers>(new Map());
  const travelled = useRef(0);

  function cancel() {
    if (!saving) onCancel();
  }
  useModalFocus(panelRef, panelRef, cancel);

  // A photo that was decoded before React attached onLoad.
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) setPhoto({ w: img.naturalWidth, h: img.naturalHeight });
  }, []);

  function move(by: { x: number; y: number }, scale?: number, from?: { x: number; y: number }) {
    if (!photo || saving) return;
    setView((now) => movePhoto(photo, now, by, scale, from));
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    // The mouse's other buttons, and a third finger, do nothing.
    if (event.button > 0 || fingers.current.size === 2) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    // A second finger is a pinch, not a tap.
    travelled.current = fingers.current.size === 0 ? 0 : TAP_SLOP;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!fingers.current.has(event.pointerId)) return;
    const from = grip(fingers.current);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const to = grip(fingers.current);
    travelled.current += Math.hypot(to.x - from.x, to.y - from.y);
    const { left, top, width: side } = event.currentTarget.getBoundingClientRect();
    if (!side) return;
    move(
      { x: (to.x - from.x) / side, y: (to.y - from.y) / side },
      from.spread ? to.spread / from.spread : 1,
      { x: (from.x - left) / side - 0.5, y: (from.y - top) / side - 0.5 },
    );
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (!fingers.current.delete(event.pointerId) || event.type === 'pointercancel') return;
    if (fingers.current.size > 0 || travelled.current >= TAP_SLOP) return;
    // A tap brings that point to the middle: the way without dragging.
    const { left, top, width: side } = event.currentTarget.getBoundingClientRect();
    if (side) move({ x: 0.5 - (event.clientX - left) / side, y: 0.5 - (event.clientY - top) / side });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const by = ARROWS[event.key];
    if (!by) return;
    // Not the scroll of the dialog.
    event.preventDefault();
    move(by);
  }

  async function confirm() {
    if (!photo || !imgRef.current || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');
      // JPEG has no transparency: without this, a logo in PNG comes out on black.
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      const { x, y, side } = cropSquare(photo, view);
      ctx.drawImage(imgRef.current, x, y, side, side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', OUTPUT_QUALITY);
      });
      if (!blob) throw new Error('Failed to encode JPEG');
      await onConfirm(blob);
    } catch (err) {
      console.error('Error saving the photo:', err);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const box = photo ? photoBox(photo, view) : null;
  const percent = (part: number) => `${part * 100}%`;

  return createPortal(
    <div className={styles.overlay} onMouseDown={(event) => { if (event.target === event.currentTarget) cancel(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className={styles.dialog}>
        <h2 id={titleId} className={styles.dialogTitle}>{t('profile.crop_title')}</h2>
        <div
          role="group"
          tabIndex={0}
          aria-label={t('account.crop_photo')}
          aria-describedby={hintId}
          className={styles.cropFrame}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onKeyDown={onKeyDown}
        >
          {/* A picked file, not one next/image could optimise. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={imageUrl}
            alt=""
            draggable={false}
            onLoad={(event) => {
              const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
              // An SVG without a size has none.
              if (w > 0 && h > 0) setPhoto({ w, h });
              else onUnreadable();
            }}
            onError={onUnreadable}
            style={box
              ? { width: percent(box.width), height: percent(box.height), left: percent(box.left), top: percent(box.top) }
              : { visibility: 'hidden' }}
          />
        </div>
        <p id={hintId} className={styles.cropHint}>{t('profile.crop_hint')}</p>
        <label htmlFor={zoomId} className={styles.cropZoom}>
          <span>{t('profile.crop_zoom')}</span>
          <input
            id={zoomId}
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.05}
            value={view.zoom}
            aria-valuetext={`${view.zoom.toFixed(1)}×`}
            disabled={!photo}
            onChange={(event) => {
              const zoom = Number(event.target.value);
              if (photo && !saving) setView((now) => insidePhoto(photo, { ...now, zoom }));
            }}
          />
        </label>
        {failed && <FormMessage tone="error">{t('account.photo_failed')}</FormMessage>}
        <div className={styles.dialogActions}>
          <Button onClick={cancel} disabled={saving}>{t('common.cancel')}</Button>
          <Button look="primary" busy={saving} disabled={!photo} onClick={() => { void confirm(); }}>
            {saving ? t('account.photo_saving') : t('account.crop_use')}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
