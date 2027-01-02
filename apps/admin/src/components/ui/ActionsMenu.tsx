'use client';

import {
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

export interface ActionsMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** danger = red (destroys or stops something), warning = orange. */
  tone?: 'danger' | 'warning' | 'default';
}

interface ActionsMenuProps {
  /** Text of the button that opens the menu. With `compact` it is only the accessible name. */
  label: string;
  items: ActionsMenuItem[];
  /** A small icon button, for table rows. */
  compact?: boolean;
  align?: 'left' | 'right';
}

const TONE: Record<NonNullable<ActionsMenuItem['tone']>, string> = {
  // -700 on the panel surface passes AA in light mode; -400 in dark mode.
  danger: 'text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20',
  warning: 'text-orange-700 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-900/20',
  default: 'text-ink hover:bg-surface-sunken',
};

/** Space between the button and the menu (the old mt-1). */
const MENU_GAP = 4;
/** Space the menu keeps from the edges of the window. */
const MENU_MARGIN = 8;

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface MenuPlacement {
  top: number;
  left: number;
  direction: 'down' | 'up';
}

/**
 * Where the menu goes, in window coordinates: under the button, or above it when it does not
 * fit below and there is more room above (the last row of a table, a button near the bottom
 * nav). Always inside the window: pushed in from the edges, never cut by one.
 */
export function placeMenu(
  button: Box,
  menu: { width: number; height: number },
  windowSize: { width: number; height: number },
  align: 'left' | 'right',
): MenuPlacement {
  const roomBelow = windowSize.height - MENU_MARGIN - (button.bottom + MENU_GAP);
  const roomAbove = button.top - MENU_GAP - MENU_MARGIN;
  const direction = menu.height > roomBelow && roomAbove > roomBelow ? 'up' : 'down';
  const wantedTop = direction === 'up' ? button.top - MENU_GAP - menu.height : button.bottom + MENU_GAP;
  const top = Math.max(MENU_MARGIN, Math.min(wantedTop, windowSize.height - MENU_MARGIN - menu.height));
  const wantedLeft = align === 'right' ? button.right - menu.width : button.left;
  const left = Math.max(MENU_MARGIN, Math.min(wantedLeft, windowSize.width - MENU_MARGIN - menu.width));
  return { top, left, direction };
}

// The fixed menu is the items' offset parent. Scroll only this container so the
// panel stays put and its scroll listener does not dismiss the menu (TG-341).
function focusMenuItem(item: HTMLButtonElement) {
  item.focus({ preventScroll: true });
  const menu = item.parentElement;
  if (!menu) return;
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  if (top < menu.scrollTop) menu.scrollTop = top;
  else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = Math.min(top, bottom - menu.clientHeight);
}

/**
 * A menu kept apart from the everyday buttons, for actions that destroy or stop something
 * (TG-140): reject, suspend, block, delete, deactivate. It renders nothing when it has no items.
 *
 * The menu is drawn in a portal on <body> with a fixed position (PR #1465): inside a table
 * (DataTable is overflow-hidden and overflow-x-auto) or the panel's scroll container, an
 * absolute menu was cut to its first few pixels and its items could not be clicked. It opens
 * above the button when it does not fit below, closes on Escape, on a click outside and when
 * anything behind it scrolls, and gives the focus back to the button when it closes from the
 * keyboard or after choosing an item.
 */
export function ActionsMenu({ label, items, compact = false, align = 'right' }: ActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const showMenu = open && items.length > 0;

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPlacement(null);
    if (returnFocus) buttonRef.current?.focus({ preventScroll: true });
  }, []);

  const place = useCallback(() => {
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!button || !menu) return;
    setPlacement(placeMenu(
      button.getBoundingClientRect(),
      { width: menu.offsetWidth, height: menu.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      align,
    ));
  }, [align]);

  // Measured before the browser paints, so the menu never shows in the wrong place; again when
  // its items change while it is open (its height changes).
  useLayoutEffect(() => {
    if (showMenu) place();
  }, [showMenu, place, items.length]);

  // Once placed (a hidden element cannot take the focus), the first item gets it, as in any menu.
  const placed = placement !== null;
  useEffect(() => {
    if (!showMenu || !placed) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
    if (first) focusMenuItem(first);
  }, [showMenu, placed]);

  useEffect(() => {
    if (!showMenu) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && Boolean(buttonRef.current?.contains(target) || menuRef.current?.contains(target));
    const focusInMenu = () => Boolean(menuRef.current?.contains(document.activeElement));
    const onPointerDown = (e: Event) => {
      if (!inside(e.target)) close(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
      }
    };
    // Whatever scrolls behind the menu (the window, the panel's <main>, a table) moves the button
    // away from it: the menu closes instead of floating somewhere else.
    const onScroll = (e: Event) => {
      if (!inside(e.target)) close(focusInMenu());
    };
    const onResize = () => place();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [showMenu, close, place]);

  // Arrow keys move between the items; Tab leaves the menu back on its button (the menu lives
  // at the end of <body>, so the browser's own Tab would jump out of the page).
  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      close(true);
      return;
    }
    const enabled = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
    );
    if (enabled.length === 0) return;
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'ArrowDown' ? (at + 1) % enabled.length
        : e.key === 'ArrowUp' ? (at <= 0 ? enabled.length - 1 : at - 1)
          : e.key === 'Home' ? 0
            : e.key === 'End' ? enabled.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    focusMenuItem(enabled[next]!);
  };

  if (items.length === 0) return null;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          // Inside a clickable row or a card that is a link, opening the menu is not opening the row.
          e.preventDefault();
          e.stopPropagation();
          if (showMenu) close(false);
          else setOpen(true);
        }}
        aria-haspopup="menu"
        aria-expanded={showMenu}
        aria-controls={showMenu ? menuId : undefined}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        className={
          compact
            ? 'inline-flex h-11 w-11 items-center justify-center rounded text-ink-muted hover:bg-surface-sunken lg:h-7 lg:w-7'
            : 'inline-flex min-h-11 items-center gap-1.5 rounded-md border border-line bg-surface-elevated px-3 text-sm font-medium text-ink hover:bg-surface-sunken transition-colors lg:min-h-9'
        }
      >
        {!compact && label}
        <MoreVertical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </button>
      {showMenu &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            data-placement={placement?.direction}
            // React events bubble out of a portal to the menu's React parents (a row's onClick, a
            // card's Link): a click on an item stays in the menu.
            onClick={(e) => e.stopPropagation()}
            onKeyDown={onMenuKeyDown}
            style={{
              position: 'fixed',
              top: placement?.top ?? 0,
              left: placement?.left ?? 0,
              visibility: placement ? 'visible' : 'hidden',
            }}
            className="z-50 max-h-[calc(100dvh-1rem)] w-56 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-line bg-surface-elevated py-1 shadow-lg"
          >
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
                className={`flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-9 ${TONE[item.tone ?? 'default']}`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
