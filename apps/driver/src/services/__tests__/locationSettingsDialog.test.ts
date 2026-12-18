import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetSettingsDialogForTests,
  settingsDialogRefused,
  takeSettingsDialogTurn,
} from '../locationSettingsDialog';

describe('automatic location settings dialog (TG-161)', () => {
  beforeEach(__resetSettingsDialogForTests);

  it('grants one turn per session, and resets for the next test session', () => {
    expect(takeSettingsDialogTurn()).toBe(true);
    expect(takeSettingsDialogTurn()).toBe(false);
    expect(takeSettingsDialogTurn()).toBe(false);

    __resetSettingsDialogForTests();
    expect(takeSettingsDialogTurn()).toBe(true);
  });

  it('recognizes only the native refusal code', () => {
    expect(settingsDialogRefused({ code: 'ERR_LOCATION_SETTINGS_UNSATISFIED' })).toBe(true);
    expect(settingsDialogRefused({ code: 'ERR_LOCATION_UNAVAILABLE' })).toBe(false);
    expect(settingsDialogRefused(new Error('Location request failed due to unsatisfied device settings'))).toBe(false);
    expect(settingsDialogRefused(null)).toBe(false);
    expect(settingsDialogRefused('ERR_LOCATION_SETTINGS_UNSATISFIED')).toBe(false);
  });
});
