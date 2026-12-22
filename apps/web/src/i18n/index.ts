// SPDX-License-Identifier: Apache-2.0
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import es from './es.json';

export const LANGUAGES = { en: 'English', es: 'Español' } as const;
const STORAGE_KEY = 'musical-sketch-language';

const preferred = () => {
  const candidates = [localStorage.getItem(STORAGE_KEY), ...navigator.languages];
  return candidates.map((c) => c?.slice(0, 2)).find((c) => c && c in LANGUAGES) ?? 'en';
};

i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language;
  localStorage.setItem(STORAGE_KEY, language);
});

export const i18nReady = i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, es: { translation: es } },
  lng: preferred(),
  fallbackLng: 'en',
  // React escapes on output.
  interpolation: { escapeValue: false },
});
export default i18n;
