import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button, [href], input, select, textarea';

/** The radios of a group are one stop of the Tab key: any of them can be the edge of the dialog. */
function sameStop(a: Element | null, b: HTMLElement): boolean {
  return a === b || (a instanceof HTMLInputElement && b instanceof HTMLInputElement
    && a.type === 'radio' && b.type === 'radio' && a.name === b.name);
}

/**
 * The keyboard in a dialog of the ride, as in components/ConfirmDialog: the focus goes in when it
 * opens, Tab stays inside, Escape closes it (not while it is sending) and the focus goes back to
 * what opened it.
 */
export function useDialog(panel: RefObject<HTMLElement | null>, onClose: () => void, busy: boolean): void {
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!latest.current.busy) latest.current.onClose();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE))
        // `:disabled` counts a control inside a disabled fieldset too.
        .filter((item) => !item.matches(':disabled'));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        // Everything is disabled while it sends: the focus waits in the panel, not in the page behind.
        e.preventDefault();
        panel.current.focus();
        return;
      }
      const active = document.activeElement;
      const outside = !panel.current.contains(active) || active === panel.current;
      if (e.shiftKey && (outside || sameStop(active, first))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (outside || sameStop(active, last))) {
        e.preventDefault();
        (items.find((item) => sameStop(item, first) && (item as HTMLInputElement).checked) ?? first).focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, [panel]);
}
