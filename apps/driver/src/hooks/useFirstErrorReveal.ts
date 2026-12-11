import { useCallback, useRef } from 'react';
import type { ScrollView, TextInput, View } from 'react-native';

/** Space kept above the field so its label stays visible after the scroll. */
const SCROLL_MARGIN = 24;

/**
 * The first key of `order` that has an error, or null. `order` is the order
 * the fields appear on screen, top to bottom.
 */
export function firstErrorKey<K extends string>(
  order: readonly K[],
  errors: Partial<Record<string, unknown>>,
): K | null {
  return order.find((key) => !!errors[key]) ?? null;
}

/**
 * TG-72: on a long form, "Siguiente" with an error above the fold looked like
 * a dead button. This hook lets a screen scroll to the first field with an
 * error and give it focus.
 *
 * - `scrollRef` goes on the ScrollView, `contentRef` on a View that wraps
 *   everything inside it (positions are measured against that View).
 * - `fieldRef(key)` goes on a View around each field (with collapsable={false},
 *   or Android may flatten it away and the measurement fails).
 * - `inputRef(key)` goes on the TextInput of a field that can take focus.
 */
export function useFirstErrorReveal<K extends string>(order: readonly K[]) {
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const fields = useRef(new Map<K, View | null>());
  const inputs = useRef(new Map<K, TextInput | null>());
  const fieldCallbacks = useRef(new Map<K, (node: View | null) => void>());
  const inputCallbacks = useRef(new Map<K, (node: TextInput | null) => void>());

  const fieldRef = useCallback((key: K) => {
    let cb = fieldCallbacks.current.get(key);
    if (!cb) {
      cb = (node) => { fields.current.set(key, node); };
      fieldCallbacks.current.set(key, cb);
    }
    return cb;
  }, []);

  const inputRef = useCallback((key: K) => {
    let cb = inputCallbacks.current.get(key);
    if (!cb) {
      cb = (node) => { inputs.current.set(key, node); };
      inputCallbacks.current.set(key, cb);
    }
    return cb;
  }, []);

  /** Scrolls to the first field with an error and focuses it. Returns its key. */
  const revealFirstError = useCallback(
    (errors: Partial<Record<string, unknown>>): K | null => {
      const key = firstErrorKey(order, errors);
      if (!key) return null;
      const field = fields.current.get(key);
      const content = contentRef.current;
      const focus = () => inputs.current.get(key)?.focus?.();

      if (field && content) {
        field.measureLayout(
          content,
          (_x, y) => {
            scrollRef.current?.scrollTo({ y: Math.max(0, y - SCROLL_MARGIN), animated: true });
            focus();
          },
          focus,
        );
      } else {
        focus();
      }
      return key;
    },
    [order],
  );

  return { scrollRef, contentRef, fieldRef, inputRef, revealFirstError };
}
