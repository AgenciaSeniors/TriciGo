// These two display preferences are optional. Browsers can deny access to
// localStorage itself or reject a write even when reads still work.
type DisplayKey = 'admin-theme' | 'admin-sidebar-collapsed';

export function readPanelPreference(key: DisplayKey): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePanelPreference(key: DisplayKey, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Keep the current React state. The next explicit change can retry.
  }
}
