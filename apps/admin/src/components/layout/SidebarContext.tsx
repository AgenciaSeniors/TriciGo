'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { readPanelPreference, savePanelPreference } from './panelPreferences';

type SidebarContextType = {
  /** The menu over the page, on phones and tablets (only relevant under lg) */
  isOpen: boolean;
  toggle: () => void;
  close: () => void;
  /** Desktop collapsed state (icon-only rail) */
  isCollapsed: boolean;
  toggleCollapsed: () => void;
};

const COLLAPSE_KEY = 'admin-sidebar-collapsed';

const SidebarContext = createContext<SidebarContextType>({
  isOpen: false,
  toggle: () => {},
  close: () => {},
  isCollapsed: false,
  toggleCollapsed: () => {},
});

export function SidebarProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);

  useEffect(() => {
    const saved = readPanelPreference(COLLAPSE_KEY);
    if (saved === '1') setIsCollapsed(true);
  }, []);

  const toggle = useCallback(() => setIsOpen((v) => !v), []);
  const close = useCallback(() => setIsOpen(false), []);
  const toggleCollapsed = useCallback(() => {
    setIsCollapsed((v) => {
      const next = !v;
      savePanelPreference(COLLAPSE_KEY, next ? '1' : '0');
      return next;
    });
  }, []);

  return (
    <SidebarContext.Provider value={{ isOpen, toggle, close, isCollapsed, toggleCollapsed }}>
      {children}
    </SidebarContext.Provider>
  );
}

export function useSidebar() {
  return useContext(SidebarContext);
}
