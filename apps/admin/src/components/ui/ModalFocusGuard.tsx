'use client';

import { useEffect } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from './AdminToast';
import { focusableIn, isOpenWindow, openWindow, watchDialogs, type WindowExit } from './dialogFocus';

const WINDOW = '[role="dialog"][aria-modal="true"]';

function nameOf(el: HTMLElement): string {
  return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
}

/**
 * Gives the windows that a page still draws by hand the keyboard of AdminDialog: the focus goes in,
 * Tab stays inside, Escape presses the window's own «Cancelar» and the focus comes back to the
 * control that opened it. With something typed, the first Escape goes to «Cancelar» and a notice
 * says what it would lose: the window has no place of its own for it. Mounted once in the shell, so
 * no page has to do anything; a page that moves its window to AdminDialog stops needing it.
 */
export function ModalFocusGuard() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  useEffect(() => {
    watchDialogs();
    const wayOut = [t('common.cancel'), t('common.close')];
    const open = new Map<HTMLElement, () => void>();

    const exitOf = (node: HTMLElement): WindowExit => {
      const cancel = () => focusableIn(node).find((el) => el.tagName === 'BUTTON' && wayOut.includes(nameOf(el)));
      let takeBack: (() => void) | undefined;
      return {
        // After every other listener: some pages already close their window on Escape.
        leave: () => { setTimeout(() => { if (node.isConnected) cancel()?.click(); }, 0); },
        warn: (on) => {
          takeBack?.();
          takeBack = undefined;
          if (!on) return;
          cancel()?.focus();
          takeBack = showToast('warning', t('common.unsaved_window'));
        },
      };
    };

    const sync = () => {
      for (const [node, closed] of open) {
        if (node.isConnected) continue;
        open.delete(node);
        closed();
      }
      for (const node of document.querySelectorAll<HTMLElement>(WINDOW)) {
        if (isOpenWindow(node)) continue;
        open.set(node, openWindow(node, exitOf(node)));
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
  }, [t, showToast]);
  return null;
}
