import { useEffect, useState } from 'react';
import { chooseQuality, measuredRate, preferences, type Preference, type Quality } from './model';

interface NetworkHint extends EventTarget {
  downlink?: number;
  effectiveType?: string;
  type?: string;
  saveData?: boolean;
  rtt?: number;
}

const storageKey = 'tricigo.journey.quality';

export function useQuality() {
  const [choice, setChoice] = useState<Preference>('auto');
  const [quality, setQuality] = useState<Quality>('lite');
  const [saving, setSaving] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    try {
      const value = localStorage.getItem(storageKey);
      setChoice(preferences.find(item => item === value) ?? 'auto');
    } catch { /* Storage may be disabled. */ }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const nav = navigator as Navigator & { connection?: NetworkHint; deviceMemory?: number };
    const net = nav.connection;
    let samples: number[] = [];
    const update = () => {
      const measured = samples.length ? Math.min(...samples) : undefined;
      const hint = net?.downlink;
      const mbps = hint && measured ? Math.min(hint, measured) : hint ?? measured;
      setSaving(!!net?.saveData);
      setQuality(chooseQuality(choice, {
        mbps, effectiveType: net?.effectiveType, rtt: net?.rtt, saveData: net?.saveData,
        cellular: net?.type === 'cellular', cores: nav.hardwareConcurrency, memory: nav.deviceMemory,
      }));
    };
    const change = () => { samples = []; update(); };
    const observe = (entries: PerformanceEntry[]) => {
      for (const item of entries) {
        const entry = item as PerformanceResourceTiming;
        if (!entry.name.startsWith(location.origin + '/') || entry.initiatorType !== 'img') continue;
        const rate = measuredRate(entry.transferSize, entry.duration);
        if (rate !== undefined) samples = [...samples.slice(-2), rate];
      }
      update();
    };
    update();
    net?.addEventListener('change', change);
    let observer: PerformanceObserver | undefined;
    if (choice === 'auto' && typeof PerformanceObserver !== 'undefined') {
      try {
        observer = new PerformanceObserver(list => observe(list.getEntries()));
        observer.observe({ type: 'resource', buffered: true });
      } catch { /* A network hint alone is sufficient. */ }
    }
    return () => {
      observer?.disconnect();
      net?.removeEventListener('change', change);
    };
  }, [choice]);

  function select(next: Preference) {
    setChoice(next);
    try { localStorage.setItem(storageKey, next); } catch { /* Session only. */ }
  }
  return { choice, quality, select, reduced, saving };
}
