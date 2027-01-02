import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { ThemeProvider, useTheme } from '@/components/layout/ThemeProvider';
import { SidebarProvider, useSidebar } from '@/components/layout/SidebarContext';

function Controls() {
  const { theme, toggle } = useTheme();
  const { isCollapsed, toggleCollapsed } = useSidebar();
  return <>
    <button onClick={toggle}>{theme}</button>
    <button onClick={toggleCollapsed}>{isCollapsed ? 'collapsed' : 'expanded'}</button>
  </>;
}

function Panel() {
  return <ThemeProvider><SidebarProvider><Controls /></SidebarProvider></ThemeProvider>;
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-color-scheme: dark)' }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem('admin-theme');
  localStorage.removeItem('admin-sidebar-collapsed');
  document.documentElement.classList.remove('dark');
  document.documentElement.style.colorScheme = '';
});

function expectControls(theme: 'light' | 'dark', sidebar: 'expanded' | 'collapsed') {
  expect(getButton(theme)).toBeTruthy();
  expect(getButton(sidebar)).toBeTruthy();
  expect(document.documentElement.classList.contains('dark')).toBe(theme === 'dark');
  expect(document.documentElement.style.colorScheme).toBe(theme);
}

it('leaves the public view usable when the browser denies access to storage itself', async () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  await renderScreen(() => <ThemeProvider><Controls /></ThemeProvider>);
  expectControls('dark', 'expanded');
  await press(getButton('dark'));
  expectControls('light', 'expanded');
});

it('falls back to the system theme and an expanded rail when reading preferences fails', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  await renderScreen(Panel);
  expectControls('dark', 'expanded');
});

it('retains both toggles in memory when full and saves the next change after recovery', async () => {
  const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  await renderScreen(Panel);
  await press(getButton('dark'));
  await press(getButton('expanded'));
  expectControls('light', 'collapsed');
  save.mockRestore();
  await press(getButton('light'));
  await press(getButton('collapsed'));
  expectControls('dark', 'expanded');
  expect(localStorage.getItem('admin-theme')).toBe('dark');
  expect(localStorage.getItem('admin-sidebar-collapsed')).toBe('0');
});

it('honors saved choices over system defaults when storage works', async () => {
  localStorage.setItem('admin-theme', 'light');
  localStorage.setItem('admin-sidebar-collapsed', '1');
  await renderScreen(Panel);
  expectControls('light', 'collapsed');
});
