'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect, useState } from 'react';
import es from '@tricigo/i18n/locales/es/global-error.json';
import en from '@tricigo/i18n/locales/en/global-error.json';
import pt from '@tricigo/i18n/locales/pt/global-error.json';
import { readSavedLanguage } from '@/lib/webLanguageStorage';
import { useResolvedTheme } from '@/lib/webTheme';
import { montserrat } from './webFonts';

// This document replaces the layout. Neither its CSS nor the language
// provider is guaranteed to be available, even when the browser is online.
const messages = { es, en, pt };

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [language, setLanguage] = useState<keyof typeof messages>('es');
  const copy = messages[language];
  const theme = useResolvedTheme();
  const dark = theme === 'dark';

  useEffect(() => {
    const saved = readSavedLanguage();
    if (saved === 'en' || saved === 'pt') setLanguage(saved);
  }, []);

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang={language} data-theme={theme}>
      <head>
        <title>{copy.title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body
        className={montserrat.className}
        style={{
          margin: 0,
          backgroundColor: dark ? '#0d0d1a' : '#fff',
          color: dark ? '#f5f5f5' : '#1a1a1a',
        }}
      >
        <main
          style={{
            boxSizing: 'border-box',
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            paddingBlock: '2rem',
            paddingInline: 'min(5vw, 2rem)',
            overflowWrap: 'anywhere',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2rem)', fontWeight: 800, margin: '0 0 1rem' }}>
            {copy.title}
          </h1>
          <p role="alert" style={{ color: dark ? '#a0a0a0' : '#666', margin: '0 0 2rem', lineHeight: 1.5 }}>
            {copy.message}
          </p>
          <button
            type="button"
            className={montserrat.className}
            onClick={reset}
            style={{
              background: dark ? '#FF6D38' : '#FF4D00',
              color: '#000',
              minHeight: 48,
              border: 'none',
              paddingBlock: '0.75rem',
              paddingInline: 'min(5vw, 2rem)',
              borderRadius: '0.5rem',
              fontSize: '1rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {copy.retry}
          </button>
        </main>
      </body>
    </html>
  );
}
