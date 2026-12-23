'use client';

// The end of the booking: what is about to be asked for, any notice, and the one request button.
// On a phone it is a bar fixed at the bottom of the window. It counts as covering that edge, so every
// focus stops above it and the end of the page can be read (lib/coveredEdges.ts). When it would take
// too much of the window (large text, a long notice, a phone on its side) it goes back into the page,
// where the form ends (TG-10).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { coverEdge } from '@/lib/coveredEdges';
import { DISABLED_BUTTON_STYLE } from '@/components/FormField';

/** Where book.css fixes the bar. Wider, the button is at the end of the form. */
const PHONE = '(max-width: 768px)';
/** The part of the window's height the fixed bar may take. */
const MAX_SHARE = 0.34;
/** It is fixed again only when it is clearly shorter: at the limit it would jump back and forth. */
const FIXED_AGAIN_SHARE = 0.28;

/** Fixed or not, from its height and the window's. Exported for the tests: jsdom has no layout. */
export function barFitsWindow(height: number, windowHeight: number, wasInPage: boolean): boolean {
  return height <= windowHeight * (wasInPage ? FIXED_AGAIN_SHARE : MAX_SHARE);
}

function useBarPlace() {
  const ref = useRef<HTMLDivElement>(null);
  const noticesRef = useRef<HTMLDivElement>(null);
  const [inPage, setInPage] = useState(false);
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const bar = ref.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    let was = false;
    const measure = () => {
      const height = bar.offsetHeight;
      // Without the notices: one that appears on a tap must not send the bar away from that tap.
      was = !barFitsWindow(height - (noticesRef.current?.offsetHeight ?? 0), window.innerHeight, was);
      setInPage(was);
      setPhone(window.matchMedia?.(PHONE).matches ?? false);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  const covers = phone && !inPage;
  useLayoutEffect(() => (covers && ref.current ? coverEdge('bottom', ref.current) : undefined), [covers]);
  return { ref, noticesRef, inPage };
}

function PersonIcon() {
  return (
    <svg aria-hidden="true" width="1.3em" height="1.3em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

function PaymentIcon() {
  return (
    <svg aria-hidden="true" width="1.3em" height="1.3em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 12h.01M18 12h.01" />
    </svg>
  );
}

/** Takes the person to the block where one of the choices is made. */
function goTo(id: string) {
  const block = document.getElementById(id);
  if (!block) return;
  block.focus({ preventScroll: true });
  block.scrollIntoView?.({ block: 'start' });
}

interface Choice {
  text: string;
  /** The block of the form where it is chosen. */
  target: string;
}

interface RequestBarProps {
  notices: ReactNode;
  /** Who it is for. Null while there is no choice to say. */
  who: Choice | null;
  payment: Choice | null;
  /** Why the button cannot be used yet. */
  missing: string | null;
  label: string;
  disabled: boolean;
  busy: boolean;
  onRequest: () => void;
}

export function RequestBar({ notices, who, payment, missing, label, disabled, busy, onRequest }: RequestBarProps) {
  const { t } = useTranslation('web');
  const { ref, noticesRef, inPage } = useBarPlace();
  const choices = [
    ...(who ? [{ ...who, className: 'booking-cta-who', icon: <PersonIcon />, says: null }] : []),
    ...(payment ? [{ ...payment, className: undefined, icon: <PaymentIcon />, says: t('book.payment_method') }] : []),
  ];
  return (
    <div ref={ref} className="booking-cta" data-in-page={inPage || undefined}>
      <div ref={noticesRef} className="booking-cta-notices">{notices}</div>
      {choices.length > 0 && (
        <div className="booking-cta-choices">
          {choices.map((choice) => (
            <button key={choice.target} type="button" className={choice.className} onClick={() => goTo(choice.target)}>
              {choice.icon}
              {choice.says && <span className="sr-only">{choice.says}: </span>}
              <span>{choice.text}</span>
              <span className="sr-only">. {t('book.summary_change')}</span>
            </button>
          ))}
        </div>
      )}
      {missing && <p id="booking-cta-missing" className="booking-cta-missing">{missing}</p>}
      <button
        type="button"
        className="booking-cta-button"
        onClick={onRequest}
        disabled={disabled}
        aria-busy={busy || undefined}
        aria-describedby={missing ? 'booking-cta-missing' : undefined}
        style={disabled ? DISABLED_BUTTON_STYLE : undefined}
      >
        {label}
      </button>
    </div>
  );
}
