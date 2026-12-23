'use client';

import { useEffect } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { focusableIn, isOpenWindow, openWindow, watchDialogs } from './dialogFocus';

const WINDOW = '[role="dialog"][aria-modal="true"]';

function nameOf(el: HTMLElement): string {
  return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
}

/**
 * Gives the windows that a page still draws by hand the keyboard of AdminDialog: the focus goes in,
 * Tab stays inside, Escape presses the window's own «Cancelar» and the focus comes back to the
 * control that opened it. With something typed, the first Escape only goes to «Cancelar». Mounted once in the shell, so no page has to do anything; a page that
 * moves its window to AdminDialog stops needing it.
 */
export function ModalFocusGuard() {
  const { t } = useTranslation('admin');
  useEffect(() => {
    watchDialogs();
    const wayOut = [t('common.cancel'), t('common.close')];
    const open = new Map<HTMLElement, () => void>();
    const typed = new WeakSet<HTMLElement>();

    const leave = (node: HTMLElement) => {
      // After every other listener: some pages already close their window on Escape.
      setTimeout(() => {
        if (!node.isConnected) return;
        const cancel = focusableIn(node).find((el) => el.tagName === 'BUTTON' && wayOut.includes(nameOf(el)));
        if (typed.has(node) && document.activeElement !== cancel) cancel?.focus();
        else cancel?.click();
      }, 0);
    };

    const sync = () => {
      for (const [node, closed] of open) {
        if (node.isConnected) continue;
        open.delete(node);
        closed();
      }
      for (const node of document.querySelectorAll<HTMLElement>(WINDOW)) {
        if (isOpenWindow(node)) continue;
        open.set(node, openWindow(node, () => leave(node)));
        node.addEventListener('input', () => typed.add(node));
        // A window that chooses its own first field (autoFocus) keeps it.
        if (!node.contains(document.activeElement)) focusableIn(node)[0]?.focus({ preventScroll: true });
      }
    };

    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      for (const closed of open.values()) closed();
    };
  }, [t]);
  return null;
}
