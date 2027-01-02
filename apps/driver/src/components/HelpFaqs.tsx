import React, { useCallback, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supportFaqService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { Button } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import type { AssistantLocale, SupportFaq } from '@tricigo/types';
import { usePageScheme } from '@/hooks/usePageScheme';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

/**
 * The questions of Help, as the team wrote them in the panel (support_faqs, 00800): the same ones the
 * assistant answers with. They were three fixed texts of the app, one of them wrong, and fixing it
 * needed a new version. When they cannot be read it says so: an old answer about money misleads.
 */
export function HelpFaqs() {
  const { i18n } = useTranslation('driver');
  const locale: AssistantLocale = i18n.language.startsWith('en') ? 'en' : i18n.language.startsWith('pt') ? 'pt' : 'es';
  // Another language is another list, and starts from nothing: neither the questions of the one
  // before nor an answer of theirs that arrives late can end up under it.
  return <Questions key={locale} locale={locale} />;
}

function Questions({ locale }: { locale: AssistantLocale }) {
  const { t } = useTranslation('driver');
  const palette = usePageScheme() === 'dark' ? cubanDark : cubanLight;
  const [faqs, setFaqs] = useState<SupportFaq[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const reads = useRef(0);

  const load = useCallback(() => {
    const read = ++reads.current;
    supportFaqService.getDriverFaqs(locale)
      .then((rows) => { if (read === reads.current) { setFaqs(rows); setFailed(false); } })
      .catch((error) => {
        console.warn('[Help] the questions could not be read:', error instanceof Error ? error.name : 'error');
        if (read === reads.current) setFailed(true);
      });
  }, [locale]);
  useRefreshOnFocus(load);

  // What was read a moment ago stays when reading it again fails.
  if (!faqs && !failed) return null;
  if (faqs && !faqs.length) return null;
  return (
    <View style={{ marginBottom: 20 }}>
      <Text variant="h4" accessibilityRole="header" style={{ color: palette.ink.primary, marginBottom: 8 }}>{t('assistant.faqs_title')}</Text>
      {faqs ? (
        <View style={{ borderRadius: 18, borderWidth: 1, borderColor: palette.line, backgroundColor: palette.bg.elev1, overflow: 'hidden' }}>
          {faqs.map(({ topic, question, answer }, index) => {
            const open = expanded === topic;
            return (
              <View key={topic} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: palette.line }}>
                <Pressable
                  testID={`faq-${topic}`}
                  onPress={() => setExpanded(open ? null : topic)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  aria-expanded={open}
                  style={{ minHeight: 56, paddingHorizontal: 16, paddingVertical: 12, gap: 12, flexDirection: 'row', alignItems: 'center' }}
                >
                  <Text variant="body" style={{ flex: 1, color: palette.ink.primary, fontWeight: open ? '700' : '500' }}>{question}</Text>
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={palette.ink.secondary} />
                </Pressable>
                {open ? <Text variant="body" style={{ color: palette.ink.primary, paddingHorizontal: 16, paddingBottom: 16 }}>{answer}</Text> : null}
              </View>
            );
          })}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <Text variant="body" accessibilityLiveRegion="polite" style={{ color: palette.ink.primary }}>{t('assistant.faqs_failed')}</Text>
          <Button title={t('assistant.try_again')} variant="outline" size="md" onPress={load} />
        </View>
      )}
    </View>
  );
}
