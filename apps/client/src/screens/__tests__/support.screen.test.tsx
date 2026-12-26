// ============================================================
// Support (app/support.tsx) in English and Portuguese: TG-92.
//
// Every text of the screen lived only in a Spanish defaultValue, the
// questions included, so a rider who chose English or Portuguese read the
// whole screen in Spanish. The test renders the real screen in each language
// and reads what it shows.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { press, getByText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import SupportScreen from '../../../app/support';
import { headerTop, sectionLabels, sideMargin } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';

vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));

const SPANISH = [
  'Contáctanos',
  'Chatea con nuestro equipo',
  'Correo electrónico',
  'Centro de Ayuda',
  'Preguntas frecuentes',
  '¿Cómo solicito un viaje?',
  '¿Cómo contacto al conductor?',
  'Disponible 24/7',
];

describe.each([
  {
    lng: 'en',
    texts: ['Support', 'Contact us', 'Chat with our team', 'Email', 'Help Center', 'Frequently asked questions', 'How do I request a ride?', 'How do I contact the driver?', 'Available 24/7'],
    question: 'How do I request a ride?',
    answer: 'Open the app, pick your destination on the map',
  },
  {
    lng: 'pt',
    texts: ['Suporte', 'Fale conosco', 'Converse com nossa equipe', 'E-mail', 'Central de Ajuda', 'Perguntas frequentes', 'Como solicito uma viagem?', 'Como entro em contato com o motorista?', 'Disponível 24/7'],
    question: 'Como solicito uma viagem?',
    answer: 'Abra o app, selecione seu destino no mapa',
  },
])('support screen in $lng', ({ lng, texts, question, answer }) => {
  it('shows its texts in that language and none in Spanish, the answers too', async () => {
    installFakeSupabase();
    await i18n.changeLanguage(lng);
    await renderScreen(SupportScreen);

    for (const text of texts) expect(screenText()).toContain(text);
    for (const text of SPANISH) expect(screenText()).not.toContain(text);

    await press(getByText(question));
    expect(screenText()).toContain(answer);
    expect(screenText()).not.toContain('Abre la app');
  });
});

describe('support screen type (TG-104)', () => {
  it('labels its sections with the shared section label', async () => {
    installFakeSupabase();
    await i18n.changeLanguage('es');
    await renderScreen(SupportScreen);
    expect(sectionLabels()).toEqual(['Contáctanos', 'Preguntas frecuentes']);
  });
});

describe.each([0, 47, 59])('support header with a %i pt top inset (TG-104 R1-03)', (top) => {
  it('puts the header line SCREEN_HEADER_TOP below the safe area, on the 20 pt gutter', async () => {
    installFakeSupabase();
    await i18n.changeLanguage('es');
    setSafeAreaInsets({ top, bottom: 34 });
    await renderScreen(SupportScreen);
    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getByText('Contáctanos'))).toBe(20);
  });
});
