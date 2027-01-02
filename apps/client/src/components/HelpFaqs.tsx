import React, { useCallback, useRef, useState } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supportFaqService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { Input } from '@tricigo/ui/Input';
import { Text } from '@tricigo/ui/Text';
import { stripAccents } from '@tricigo/utils';
import type { AssistantLocale, SupportFaq } from '@tricigo/types';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useTokens } from '@/hooks/useTokens';

// The questions of the app itself, for when the ones of the team cannot be read.
const FAQ_KEYS = [
  'faq_q1', 'faq_q2', 'faq_q3', 'faq_q4', 'faq_q5',
  'faq_q6', 'faq_q7', 'faq_q8', 'faq_q9', 'faq_q10',
] as const;

// Fold accents and case on each side separately (TG-266), like the web Help page.
const fold = (value: string) => stripAccents(value).toLowerCase();

interface Props {
  /** The one that the answers of the app name. */
  phone: string;
  /** The shadow of the cards of Help. */
  shadow: ViewStyle;
}

/** The questions of Help, with their search: only when there is a question. */
export function HelpFaqs(props: Props) {
  const { i18n } = useTranslation('common');
  const locale: AssistantLocale = i18n.language.startsWith('en') ? 'en' : i18n.language.startsWith('pt') ? 'pt' : 'es';
  // Another language is another list, and it is read then: useRefreshOnFocus does not read again when only what
  // it reads changes. Nor can an answer of the one before end up under it.
  return <Questions key={locale} locale={locale} {...props} />;
}

function Questions({ locale, phone, shadow }: Props & { locale: AssistantLocale }) {
  const { t } = useTranslation('common');
  const tokens = useTokens();
  // The questions that the team publishes in the panel (support_faqs, 00886), which are also what the assistant
  // answers with. null: they were never there, or cannot be read. Empty: the team withdrew them all, and the
  // ones of the app do not come back in their place.
  const [published, setPublished] = useState<SupportFaq[] | null>(null);
  const reads = useRef(0);
  useRefreshOnFocus(useCallback(() => {
    const read = ++reads.current;
    supportFaqService.getRiderFaqs(locale).then((faqs) => { if (read === reads.current) setPublished(faqs); }, () => {});
  }, [locale]));
  const faqs = published ?? FAQ_KEYS.map((key) => ({
    question: t(`profile.${key}`),
    answer: t(`profile.${key.replace('_q', '_a')}`, { phone }),
  }));
  // The open question, by its words: an index into the filtered list points at another question
  // once a pending search narrows it (R1 of #1789), and the published ones take the place of ours.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [faqSearch, setFaqSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  // Bugfix: `NodeJS.Timeout` isn't available in React-Native's global
  // type surface, which made tsc fail here. `setTimeout`'s return type
  // portably covers both RN and Node, and `clearTimeout` needs an arg
  // when called — passing `undefined` is a no-op under the spec and the
  // real runtime, so wrap the call so the ref's first-render `null`
  // doesn't throw in strict mode.
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchChange = (text: string) => {
    setFaqSearch(text);
    setExpandedKey(null);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => setDebouncedSearch(text), 300);
  };

  if (!faqs.length) return null;
  const query = fold(debouncedSearch.trim());
  const filtered = faqs.filter(({ question, answer }) => !query || fold(question).includes(query) || fold(answer).includes(query));
  return (
    <>
      <Text variant="h4" className="mb-3">{t('profile.help_faq_title')}</Text>
      <Input
        placeholder={t('profile.help_search_faqs')}
        value={faqSearch}
        onChangeText={handleSearchChange}
        className="mb-3"
      />
      {filtered.length === 0 ? (
        <View className="py-4 items-center">
          <Text variant="bodySmall" color="tertiary">{t('profile.help_no_faq_results')}</Text>
        </View>
      ) : filtered.map(({ question, answer }) => {
        const isExpanded = expandedKey === question;
        // TG-336: the whole card toggles, not only its 21 dp question row.
        // A plain style object: a style function can lose the box on the phone.
        return (
          <Pressable
            key={question}
            onPress={() => setExpandedKey(isExpanded ? null : question)}
            accessibilityRole="button"
            accessibilityState={{ expanded: isExpanded }}
            style={{ backgroundColor: tokens.bg.elev1, borderRadius: 14, padding: 14, marginBottom: 12, minHeight: 44, justifyContent: 'center', ...shadow }}
          >
            <View className="flex-row items-center justify-between">
              <Text variant="body" className="flex-1 mr-2" style={{ color: tokens.ink.primary }}>
                {question}
              </Text>
              <Ionicons
                name={isExpanded ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={tokens.ink.subtle}
              />
            </View>
            {isExpanded && (
              <Text variant="bodySmall" style={{ color: tokens.ink.secondary, marginTop: 8 }}>
                {answer}
              </Text>
            )}
          </Pressable>
        );
      })}
    </>
  );
}
