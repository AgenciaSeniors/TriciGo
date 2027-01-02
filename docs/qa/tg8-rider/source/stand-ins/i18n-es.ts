// Only the Spanish words of the ride's map: the live page is one light file.
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { cancel, close, retry } from '@tricigo/i18n/src/locales/es/common.json';
import { map, ride } from '@tricigo/i18n/src/locales/es/rider.json';

void i18n.use(initReactI18next).init({ lng: 'es', fallbackLng: 'es', ns: ['rider', 'common'], defaultNS: 'common', resources: { es: { common: { cancel, close, retry }, rider: { map, ride } } }, interpolation: { escapeValue: false } });
export { i18n, useTranslation };
export const initI18n = () => i18n;
