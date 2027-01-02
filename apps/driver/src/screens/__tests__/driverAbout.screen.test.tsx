import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { router } from '@tricigo/screen-test/expo-router';
import { networkAttempts } from '@tricigo/screen-test/network';
import AboutScreen from '../../../app/profile/about';

vi.mock('expo-constants', async (importOriginal) => {
  const original = await importOriginal<typeof import('expo-constants')>();
  return { ...original, default: { ...original.default, expoConfig: null } };
});

describe('driver About with no manifest', () => {
  it.each([
    ['es', 'TriciGo Conductor', 'Versión —'],
    ['en', 'TriciGo Driver', 'Version —'],
    ['pt', 'TriciGo Motorista', 'Versão —'],
  ])('reports the version as unavailable in %s', async (language, name, version) => {
    await i18n.changeLanguage(language);
    await renderScreen(AboutScreen);
    expect(screenText()).toContain(name);
    expect(screenText()).toContain(version);
  });

  it.each([
    ['es', 'Términos de servicio', 'Política de privacidad', 'Volver'],
    ['en', 'Terms of service', 'Privacy policy', 'Back'],
    ['pt', 'Termos de serviço', 'Política de privacidade', 'Voltar'],
  ])('keeps the right destinations after switching to %s', async (language, terms, privacy, back) => {
    await i18n.changeLanguage(language === 'es' ? 'pt' : 'es');
    await renderScreen(AboutScreen);
    await act(async () => { await i18n.changeLanguage(language); });

    for (const label of [terms, privacy, 'Blog', back]) {
      const button = getButton(label);
      expect(button.getAttribute('aria-label')).toBe(label);
      await press(button);
    }
    expect(router.push.mock.calls).toEqual([['/profile/terms'], ['/profile/privacy'], ['/profile/blog']]);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(networkAttempts()).toEqual([]);
  });
});
