'use client';

// ============================================================
// Questions with a search, for Help and for Support (TG-18).
//
// - A question opens with a tap, Enter or Space and says whether it is open:
//   a heading with a button, or a native <details> on /support (see Topic).
// - One question is open at a time, by its id. The language saved in the
//   browser arrives after the first draw and can reorder the results, so a
//   position in the list would open another answer (TG-431).
// - The search ignores case, accents, punctuation and the order of the words:
//   "cancelacion viaje" finds "¿Cómo cancelo un viaje?".
// - #<id> in the address opens that question, and each answer copies its link.
// ============================================================

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { HelpExample } from './AppExample';
import { stripAccents } from '@tricigo/utils';
import { SITE } from '@/lib/siteJsonLd';
import type { HelpTopic } from '@/lib/support-faq';
import { Button, ButtonLink } from './ui/Button';
import { Card } from './ui/Group';
import { Icon } from './ui/Icon';
import styles from './ui/ui.module.css';

const wordsOf = (text: string) => stripAccents(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether every word typed is in the question or its answer, whole or in part. */
function matches(topic: HelpTopic, typed: string[]): boolean {
  const text = wordsOf(`${topic.question} ${topic.answer}`).join(' ');
  return typed.every((word) => text.includes(word));
}

/** The public address of a question: it opens for anybody, with or without a session. */
const linkTo = (id: string) => `${SITE}/support#${id}`;

interface TopicProps {
  topic: HelpTopic;
  open: boolean;
  /** A press on the question. `head` is what was pressed. */
  onPress: (head: HTMLElement) => void;
  /** The browser opened or closed it on its own. */
  onBrowserToggle: (open: boolean) => void;
  native?: boolean;
  /** What follows the answer. */
  children: ReactNode;
}

/**
 * One question. In the server's HTML of /support it has to open before the
 * page's JavaScript arrives, which on a slow line takes a while: `native` uses
 * <details>. Elsewhere it is a heading with a button, whose state every screen
 * reader announces and whose question can be reached from heading to heading.
 */
function Topic({ topic, open, onPress, onBrowserToggle, native, children }: TopicProps) {
  const mark = <Icon name="chevronDown" className={styles.topicMark} />;
  if (native) {
    return (
      <details
        id={topic.id}
        className={styles.topic}
        open={open}
        // "Find in page" opens the answer that has the words.
        onToggle={(e) => onBrowserToggle(e.currentTarget.open)}
      >
        <summary
          className={styles.topicHead}
          onClick={(e) => {
            e.preventDefault();
            onPress(e.currentTarget);
          }}
        >
          <h3 className={styles.topicQuestion}>{topic.question}</h3>
          {mark}
        </summary>
        <p className={styles.topicAnswer}>{topic.answer}</p>
        {children}
      </details>
    );
  }
  const answerId = `${topic.id}-respuesta`;
  return (
    <div id={topic.id} className={styles.topic}>
      <h3>
        <button
          type="button"
          className={styles.topicHead}
          aria-expanded={open}
          aria-controls={answerId}
          onClick={(e) => onPress(e.currentTarget)}
        >
          <span className={styles.topicQuestion}>{topic.question}</span>
          {mark}
        </button>
      </h3>
      <p id={answerId} className={styles.topicAnswer} hidden={!open}>{topic.answer}</p>
      {open && children}
    </div>
  );
}

export function HelpTopics({ topics, contactHref, native }: {
  topics: HelpTopic[];
  /** Where a person writes to support when no answer helps: an anchor of the page. */
  contactHref: string;
  /** The page is in the server's HTML and has to work before its JavaScript (see Topic). */
  native?: boolean;
}) {
  const { t } = useTranslation('web');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const countId = useId();

  const typed = wordsOf(search);
  const searching = typed.length > 0;
  const shown = searching ? topics.filter((topic) => matches(topic, typed)) : topics;

  // Opening a question closes the one above it. Without this, the question just
  // tapped jumps up by the height of the answer that closed, often off the screen.
  const pressed = useRef<{ head: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const at = pressed.current;
    pressed.current = null;
    if (!at) return;
    const moved = at.head.getBoundingClientRect().top - at.top;
    if (moved !== 0) window.scrollBy({ top: moved, behavior: 'instant' });
  }, [openId]);

  function press(id: string, head: HTMLElement) {
    pressed.current = { head, top: head.getBoundingClientRect().top };
    setCopied(null);
    setOpenId(openId === id ? null : id);
  }

  // The question named in the address, on load and when the address changes.
  const known = topics.map((topic) => topic.id).join(' ');
  const linked = useRef<string | null>(null);
  useEffect(() => {
    const openLinked = () => {
      const id = window.location.hash.slice(1);
      if (!id || !known.split(' ').includes(id)) return;
      linked.current = id;
      setSearch('');
      setOpenId(id);
    };
    // Opened by the person before this code ran: keep it open, and known.
    const early = listRef.current?.querySelector('details[open]');
    if (early) setOpenId(early.id);
    openLinked();
    window.addEventListener('hashchange', openLinked);
    return () => window.removeEventListener('hashchange', openLinked);
  }, [known]);

  // Once it is drawn open: the browser looked for it before it existed.
  useEffect(() => {
    if (!linked.current || linked.current !== openId) return;
    const topic = document.getElementById(linked.current);
    if (!topic) return;
    linked.current = null;
    topic.querySelector<HTMLElement>('summary, button')?.focus({ preventScroll: true });
    topic.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  });

  function clear() {
    setSearch('');
    setOpenId(null);
    inputRef.current?.focus();
  }

  async function copyLink(id: string) {
    let ok = true;
    try {
      await navigator.clipboard.writeText(linkTo(id));
    } catch {
      ok = false;
    }
    setCopied({ id, ok });
  }

  return (
    <>
      <div className={styles.search}>
        <Icon name="search" className={styles.searchIcon} />
        <input
          ref={inputRef}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          className={`input-base ${styles.searchInput}`}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            // Typing starts over: an answer kept open would push the results away.
            setOpenId(null);
          }}
          // The phone's "search" key hides the keyboard, which covers the results.
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          // The whole name does not fit a phone: "Buscar en preguntas frecu…".
          placeholder={t('search', { ns: 'common' })}
          aria-label={t('profile.help_search_faqs', { ns: 'common' })}
          aria-describedby={countId}
        />
        {search !== '' && (
          <button
            type="button"
            className={styles.searchClear}
            aria-label={t('help.clear_search')}
            onClick={clear}
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <p id={countId} className={styles.searchCount}>
        {/* Always in the page, so a screen reader hears each new count. The number
            of questions, before anybody searches, is not news: it stays outside. */}
        {!searching && t('help.results', { count: topics.length })}
        <span role="status">
          {searching && (shown.length > 0
            ? t('help.results', { count: shown.length })
            : t('profile.help_no_faq_results', { ns: 'common' }))}
        </span>
      </p>

      {shown.length === 0 ? (
        <Card padded>
          <div className={styles.noMatch}>
            <p>{t('help.no_results_hint')}</p>
            <div className={styles.buttons}>
              <ButtonLink look="primary" href={contactHref}>{t('help.write_support')}</ButtonLink>
              <Button onClick={clear}>{t('help.clear_search')}</Button>
            </div>
          </div>
        </Card>
      ) : (
        <div ref={listRef} className={styles.card}>
          {shown.map((topic) => (
            <Topic
              key={topic.id}
              topic={topic}
              native={native}
              open={openId === topic.id}
              onPress={(head) => press(topic.id, head)}
              onBrowserToggle={(open) => {
                if (open !== (openId === topic.id)) setOpenId(open ? topic.id : null);
              }}
            >
              <div className={styles.topicActions}>
                {topic.next && <ButtonLink small href={topic.next.href}>{topic.next.label}</ButtonLink>}
                <Button small onClick={() => copyLink(topic.id)}>
                  <Icon name={copied?.id === topic.id && copied.ok ? 'check' : 'link'} size={18} />
                  {t('help.copy_link')}
                </Button>
                <span role="status" className={styles.topicStatus}>
                  {copied?.id === topic.id && (copied.ok
                    ? t('track.share_link_copied')
                    : t('help.copy_link_manual', { url: linkTo(topic.id) }))}
                </span>
              </div>
              {openId === topic.id && <HelpExample id={topic.id} />}
            </Topic>
          ))}
        </div>
      )}
    </>
  );
}
