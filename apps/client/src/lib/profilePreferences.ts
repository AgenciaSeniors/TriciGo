import AsyncStorage from '@react-native-async-storage/async-storage';
import { authService, onDeviceReconnect } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import type { Language, User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';

// Settings can unmount with a request in flight. Keep the two write lanes
// independent: a slow profile request must never delay the device language.
const languageKey = 'tricigo_language';
const pendingKey = 'tricigo_language_pending';
type Choice = { owner: string; language: Language };
let pending: Choice | null = null;
let storage = Promise.resolve();
let sending = Promise.resolve();
let consentVersion = 0;
let version = 0;
let watching = false;

function persist(operation: () => Promise<void>) {
  storage = storage.then(operation).catch(() => {
    // Device storage is best effort. Keep the visible choice and the live sync.
  });
}

function clearPending() {
  pending = null;
  persist(() => AsyncStorage.removeItem(pendingKey));
}

function send(choice: Choice) {
  sending = sending.then(async () => {
    if (pending !== choice || useAuthStore.getState().user?.id !== choice.owner) return;
    try {
      const saved = await authService.updateProfile(choice.owner, { preferred_language: choice.language });
      const { user, setUser } = useAuthStore.getState();
      if (pending !== choice || user?.id !== choice.owner || saved.id !== choice.owner) return;
      if (saved.preferred_language !== choice.language) return;
      clearPending();
      setUser({ ...user, preferred_language: choice.language });
    } catch {
      // Only the latest unconfirmed choice remains eligible for a reconnect.
    }
  });
}

function watchSession() {
  if (watching) return;
  watching = true;
  onDeviceReconnect(() => { if (pending) send(pending); });
  useAuthStore.subscribe((next, previous) => {
    if (next.user?.id === previous.user?.id) return;
    version++;
    consentVersion++;
    if (pending) clearPending();
  });
}

export function selectProfileLanguage(language: Language, owner?: string) {
  watchSession();
  version++;
  void i18n.changeLanguage(language);
  const choice = owner && useAuthStore.getState().user?.id === owner ? { owner, language } : null;
  pending = choice;
  persist(async () => {
    await AsyncStorage.setItem(languageKey, language);
    if (choice) await AsyncStorage.setItem(pendingKey, JSON.stringify(choice));
    else await AsyncStorage.removeItem(pendingKey);
  });
  if (choice) send(choice);
}

/** At startup, a device preference alone never authorizes a profile write. */
export async function resumeProfileLanguage(owner: string) {
  watchSession();
  const start = version;
  await storage;
  if (pending || start !== version) return;
  try {
    const [raw, language] = await Promise.all([AsyncStorage.getItem(pendingKey), AsyncStorage.getItem(languageKey)]);
    if (!raw || start !== version || pending || useAuthStore.getState().user?.id !== owner) return;
    const choice = JSON.parse(raw) as Choice;
    if (choice.owner !== owner || choice.language !== language || !['es', 'en', 'pt'].includes(language)) {
      clearPending();
      return;
    }
    pending = choice;
    send(choice);
  } catch {
    // Missing or unreadable local data is not a reason to change a profile.
  }
}

export async function saveEmailConsent(owner: string, enabled: boolean) {
  watchSession();
  const request = ++consentVersion;
  const saved = await authService.setMarketingOptIn(owner, enabled, 'settings');
  const { user, setUser } = useAuthStore.getState();
  if (!saved || saved.id !== owner || user?.id !== owner || request !== consentVersion) return;
  const current: User = { ...user };
  if ('marketing_opt_in' in saved) current.marketing_opt_in = saved.marketing_opt_in;
  if ('marketing_opt_in_at' in saved) current.marketing_opt_in_at = saved.marketing_opt_in_at;
  if ('marketing_opt_in_source' in saved) current.marketing_opt_in_source = saved.marketing_opt_in_source;
  setUser(current);
}
