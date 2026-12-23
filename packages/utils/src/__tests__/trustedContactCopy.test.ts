import { describe, expect, it } from 'vitest';
import en from '../../../i18n/src/locales/en/common.json';
import es from '../../../i18n/src/locales/es/common.json';
import pt from '../../../i18n/src/locales/pt/common.json';

// The web profile consumes common.web, not web.trusted_contacts.
// Read the same labels as the switches so a rename cannot strand the explanation.
describe.each([
  { lang: 'es', copy: es, noApp: /(?:no necesitan|sin instalar) (?:la )?app/i, emergency: /emergencia/i,
    passenger: /pasajero/i, email: /correo/i, link: /enlace/i, driving: /conduces/i, guest: /otra persona/i },
  { lang: 'en', copy: en, noApp: /(?:do not need|don't need|without) (?:the )?app/i, emergency: /emergency/i,
    passenger: /passenger/i, email: /email/i, link: /link/i, driving: /driv(e|ing)/i, guest: /someone else/i },
  { lang: 'pt', copy: pt, noApp: /(?:não precisam do|sem instalar o) app/i, emergency: /emergência/i,
    passenger: /passageiro/i, email: /e-mail/i, link: /link/i, driving: /dirige/i, guest: /outra pessoa/i },
])('trusted contacts ($lang)', ({ copy, noApp, emergency, passenger, email, link, driving, guest }) => {
  const { trusted_contacts: mobile, web } = copy;

  it.each([
    ['rider', mobile.desc, mobile.auto_share],
    ['driver', mobile.desc_driver, mobile.auto_share],
    ['web', web.trusted_contacts_desc, web.auto_share_trip],
  ])('explains the limit and both SOS options on the %s profile', (_, text, label) => {
    expect(text).toMatch(/\b5\b/);
    expect(text).toMatch(noApp);
    expect(text).toContain('SOS');
    expect(text).toContain('SMS');
    expect(text).toMatch(emergency);
    expect(text).toContain(label);
  });

  it.each([
    ['rider', mobile.auto_share_desc],
    ['driver', mobile.auto_share_desc_driver],
    ['web', web.trusted_contacts_desc],
  ])('qualifies trip updates by role and channel for %s', (_, text) => {
    expect(text).toMatch(passenger);
    expect(text).toMatch(link);
    expect(text).toMatch(email);
    expect(text).toContain('SMS');
    expect(text).toContain('SOS');
  });

  it('distinguishes driving from riding even before opening the add sheet', () => {
    expect(mobile.desc_driver).toMatch(passenger);
    expect(mobile.desc_driver).toMatch(driving);
  });

  it('mentions the guest booking exception where riders manage contacts', () => {
    expect(mobile.desc).toMatch(guest);
    expect(web.trusted_contacts_desc).toMatch(guest);
  });
});
