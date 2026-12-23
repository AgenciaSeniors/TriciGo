// The last-resort error document can read the preference without booting
// the translation engine. Only webLanguage.ts writes it.
export const LANGUAGE_STORAGE_KEY = 'tricigo_language';

export function readSavedLanguage(): string | null {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    return null; // storage blocked: nothing saved
  }
}
