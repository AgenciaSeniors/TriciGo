'use client';

// The questions of Help, of each app (support_faqs, 00800 and 00886; TG-32, TG-38). Its assistant answers
// with them too, so a change reaches both at once, without a new version of the app. The whole team of the
// panel writes them (help.write): each text keeps who wrote it and can be brought back (EarlierTexts).
//
// The three languages are written side by side and published together. A save goes over the revision
// the editor was looking at: if somebody saved in between, nothing is written and the page shows
// what they saved next to what is being written.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircleQuestion, Plus } from 'lucide-react';
import { AppError, SUPPORT_FAQS_UNAVAILABLE, supportFaqService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { AssistantAudience, PanelSupportFaq, SupportFaqDraft, SupportFaqVersion } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { PageTitle } from '@/components/panel/PageTitle';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { useToast } from '@/components/ui/AdminToast';
import { AppTabs } from '@/components/ui/AppTabs';
import { formatAdminDate } from '@/lib/formatDate';
import { usePanelCan } from '@/lib/usePanelCan';
import { EarlierTexts, LANGUAGES, secondary, textsOf, useWriter } from './EarlierTexts';

type TextField = `${'question' | 'answer'}_${(typeof LANGUAGES)[number]}`;
const TEXTS: readonly TextField[] = LANGUAGES.flatMap((language) => [`question_${language}`, `answer_${language}`] as const);
/** The same limits as the table. */
const MAX = { question: 160, answer: 900, alternates: 8 };
const TOPIC = /^[a-z][a-z0-9_]{1,39}$/;

type Draft = SupportFaqDraft & { topic: string };
interface Editing {
  /** What was on the server when it was opened. null: a new question. */
  base: PanelSupportFaq | null;
  draft: Draft;
  /** The earlier text that was brought back and is not saved yet. */
  back?: SupportFaqVersion;
}

const toDraft = (faq: PanelSupportFaq): Draft => ({
  topic: faq.topic, question_es: faq.question_es, answer_es: faq.answer_es, question_en: faq.question_en, answer_en: faq.answer_en,
  question_pt: faq.question_pt, answer_pt: faq.answer_pt, alternates: faq.alternates, sort_order: faq.sort_order, is_active: faq.is_active,
  before_approval: faq.before_approval,
});
const blank = (faqs: readonly PanelSupportFaq[]): Draft => ({
  topic: '', question_es: '', answer_es: '', question_en: '', answer_en: '', question_pt: '', answer_pt: '', alternates: [],
  sort_order: Math.min(Math.max(0, ...faqs.map((faq) => faq.sort_order)) + 10, 9999), is_active: false, before_approval: false,
});
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
/**
 * What somebody else saved meanwhile, with what was written here on top. What nobody touched here is
 * theirs: a question that they withdrew is not published again by somebody who corrected a comma.
 */
const merged = (base: PanelSupportFaq, draft: Draft, saved: PanelSupportFaq): Draft => {
  const [before, now] = [toDraft(base), toDraft(saved)];
  const mine = (Object.keys(draft) as Array<keyof Draft>).filter((field) => !same(draft[field], before[field]));
  return { ...now, ...Object.fromEntries(mine.map((field) => [field, draft[field]])) };
};
/** As the server stores it: without the spaces around. */
const stored = (draft: Draft): Draft => ({
  ...draft, ...Object.fromEntries(TEXTS.map((field) => [field, draft[field].trim()])), alternates: draft.alternates.map((one) => one.trim()).filter(Boolean),
});
const missingTexts = (faq: SupportFaqDraft) => TEXTS.filter((field) => !faq[field].trim());

const label = 'text-12.5 font-medium text-ink';
const input = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-13.5 leading-relaxed text-ink focus:border-primary-500 focus:outline-none';
const primary = 'rounded-lg bg-primary-700 px-3.5 py-2 text-13 font-medium text-white hover:bg-primary-800 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-subtle';

/** Under a field that both changed: what is saved now. */
function Theirs({ text }: { text: string }) {
  const { t } = useTranslation('admin');
  return <span className="rounded-lg bg-amber-500/10 px-3 py-2 text-12.5 leading-relaxed text-ink"><b>{t('driver_faqs.theirs')}</b> {text}</span>;
}

export default function HelpFaqsPage() {
  const [audience, setAudience] = useState<AssistantAudience>('driver');
  return <Questions key={audience} audience={audience} onAudience={setAudience} />;
}

function Questions({ audience, onAudience }: { audience: AssistantAudience; onAudience: (audience: AssistantAudience) => void }) {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const canWrite = usePanelCan().can('help.write');
  const writer = useWriter();
  const [faqs, setFaqs] = useState<PanelSupportFaq[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** What somebody else saved meanwhile. */
  const [theirs, setTheirs] = useState<PanelSupportFaq | null>(null);
  const [leaveTo, setLeaveTo] = useState<Editing | 'list' | AssistantAudience | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const conflict = useRef<HTMLDivElement>(null);
  // Who pressed Save is at the foot of a long form, and this is at its head.
  useEffect(() => { if (theirs) conflict.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }, [theirs]);

  const message = useCallback((err: unknown): string => {
    const code = err instanceof AppError ? err.code : '';
    if (code === SUPPORT_FAQS_UNAVAILABLE) return t('driver_faqs.unavailable');
    if (['forbidden', 'invalid_topic', 'invalid_faq', 'faq_incomplete', 'faq_not_found', 'faq_changed'].includes(code)) return t(`driver_faqs.error_${code}`);
    return getErrorMessage(err);
  }, [t]);

  const load = useCallback(async (): Promise<PanelSupportFaq[]> => {
    const rows = await supportFaqService.list(audience);
    setFaqs(rows);
    setError(null);
    return rows;
  }, [audience]);
  const reload = useCallback(() => { load().catch((err: unknown) => setError(message(err))); }, [load, message]);
  useEffect(reload, [reload]);

  const dirty = useMemo(() => {
    if (!editing) return false;
    const before = editing.base ? toDraft(editing.base) : { ...blank(faqs ?? []), sort_order: editing.draft.sort_order };
    return !same(before, editing.draft);
  }, [editing, faqs]);
  // Closing the tab with something written asks first, as the browser does.
  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);

  const show = (next: Editing | null) => {
    setEditing(next);
    setTheirs(null);
    setProblem(null);
    setLeaveTo(null);
    setHistoryOpen(false);
  };
  // Nothing changes under a save: what it brings back takes the place of what is on the screen.
  const locked = !canWrite || saving;
  const go = (next: Editing | null) => {
    if (saving) return;
    if (dirty) setLeaveTo(next ?? 'list');
    else show(next);
  };
  const change = (patch: Partial<Draft>) => {
    setProblem(null);
    setEditing((now) => (now ? { ...now, draft: { ...now.draft, ...patch } } : now));
  };

  const save = async (over: PanelSupportFaq | null) => {
    if (!editing || saving) return;
    const { topic, ...faq } = editing.draft;
    setSaving(true);
    setProblem(null);
    const now = async () => (await load().catch(() => null))?.find((row) => row.topic === topic);
    const done = (saved: PanelSupportFaq | undefined) => {
      show(saved ? { base: saved, draft: toDraft(saved) } : null);
      showToast('success', t(faq.is_active ? 'driver_faqs.saved_published' : 'driver_faqs.saved_withdrawn'));
    };
    try {
      await supportFaqService.save(topic, over?.revision ?? 0, faq, audience);
      // Saved: a list that cannot be read again is not a save that failed.
      done(await now());
    } catch (err) {
      if (err instanceof AppError && err.code === 'faq_changed') {
        const other = await now();
        // The answer to a save can be lost: the one that is there is this one.
        if (other && same(toDraft(other), stored(editing.draft))) done(other);
        else if (!over) setProblem(t('driver_faqs.topic_taken'));
        else if (other) {
          setTheirs(other);
          setEditing({ ...editing, base: other, draft: merged(over, editing.draft, other) });
        } else setProblem(message(err));
      } else {
        setProblem(message(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const bringsBack = leaveTo !== null && typeof leaveTo !== 'string' && !!leaveTo.back;
  const tabs = <AppTabs value={audience} disabled={saving} onChange={(next) => (dirty ? setLeaveTo(next) : onAudience(next))} />;

  if (error && !faqs) {
    return (
      <div className="flex flex-col gap-5">
        {tabs}
        <div className="admin-card p-8">
          <DataEmptyState icon={MessageCircleQuestion} tone="danger" title={t('driver_faqs.load_error')} body={error} action={{ label: t('common.retry'), onClick: reload }} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {tabs}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <PageTitle eyebrow={t('driver_faqs.eyebrow')}>{t('sidebar.driver_faqs')}</PageTitle>
          <p className="mt-2 text-13.5 leading-relaxed text-ink-muted">{t(audience === 'rider' ? 'driver_faqs.rider_intro' : 'driver_faqs.intro')}</p>
        </div>
        {canWrite ? (
          <button type="button" className={`${secondary} inline-flex items-center gap-1.5`} disabled={!faqs || saving} onClick={() => go({ base: null, draft: blank(faqs ?? []) })}>
            <Plus className="h-4 w-4" aria-hidden="true" />{t('driver_faqs.new')}
          </button>
        ) : null}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <nav className="admin-card overflow-hidden" aria-label={t('driver_faqs.list_label')}>
          {!faqs ? (
            <div className="space-y-2 p-4">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-sunken" />)}</div>
          ) : !faqs.length ? (
            <DataEmptyState icon={MessageCircleQuestion} title={t('driver_faqs.empty')} />
          ) : (
            <ul className="divide-y divide-line">
              {faqs.map((faq) => {
                const missing = missingTexts(faq).length;
                const current = editing?.base?.topic === faq.topic;
                return (
                  <li key={faq.topic}>
                    <button type="button" aria-current={current || undefined} disabled={saving && !current} onClick={() => { if (!current) go({ base: faq, draft: toDraft(faq) }); }} className={`flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors ${current ? 'bg-surface-sunken' : 'hover:bg-surface-sunken/60'}`}>
                      <span className="text-13.5 font-medium leading-snug text-ink">{faq.question_es || faq.topic}</span>
                      <span className="flex flex-wrap gap-1.5 text-11.5 font-medium">
                        <span className={`rounded-full px-2 py-0.5 ${faq.is_active ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-sunken text-ink-muted'}`}>{t(faq.is_active ? 'driver_faqs.published' : 'driver_faqs.withdrawn')}</span>
                        {missing ? <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-amber-800 dark:text-amber-400">{t('driver_faqs.missing', { count: missing })}</span> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        {!editing ? (
          <div className="admin-card p-8"><DataEmptyState icon={MessageCircleQuestion} title={t('driver_faqs.choose')} body={t('driver_faqs.choose_body')} /></div>
        ) : (
          <form className="admin-card flex flex-col gap-5 p-5" aria-label={t('driver_faqs.editor_label')} onSubmit={(event) => { event.preventDefault(); void save(editing.base); }}>
            {editing.base ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-title-lg font-semibold text-ink">{editing.base.question_es || editing.base.topic}</h2>
                    <p className="mt-0.5 text-12.5 text-ink-muted">
                      {t('driver_faqs.last_edit', { editor: writer(editing.base), date: formatAdminDate(editing.base.updated_at) })}
                    </p>
                  </div>
                  <button type="button" className={secondary} aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>
                    {t(historyOpen ? 'driver_faqs.history_close' : 'driver_faqs.history_open')}
                  </button>
                </div>
                {historyOpen ? <EarlierTexts key={editing.base.topic} base={editing.base} onBringBack={(back) => go({ base: editing.base, draft: { ...toDraft(editing.base!), ...textsOf(back) }, back })} /> : null}
                {editing.back ? (
                  <p role="status" className="rounded-xl bg-sky-500/10 px-4 py-3 text-13 leading-relaxed text-ink">
                    {t(audience === 'rider' ? 'driver_faqs.rider_history_restored' : 'driver_faqs.history_restored', { editor: writer(editing.back), date: formatAdminDate(editing.back.saved_at) })}
                  </p>
                ) : null}
              </div>
            ) : (
              <label className="flex max-w-md flex-col gap-1.5">
                <span className={label}>{t('driver_faqs.topic')}</span>
                <input className={`${input} font-mono`} value={editing.draft.topic} maxLength={40} readOnly={saving} placeholder="recargas" onChange={(event) => change({ topic: event.target.value.trim().toLowerCase() })} />
                <span className="text-12 text-ink-muted">{t('driver_faqs.topic_help')}</span>
              </label>
            )}

            {theirs ? (
              <div ref={conflict} role="alert" className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                <p className="text-13.5 font-medium text-ink">{t('driver_faqs.conflict', { editor: theirs.editor ?? t('driver_faqs.somebody') })}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={secondary} disabled={saving} onClick={() => show({ base: theirs, draft: toDraft(theirs) })}>{t('driver_faqs.keep_theirs')}</button>
                  <button type="button" className={secondary} disabled={saving} onClick={() => void save(theirs)}>{t('driver_faqs.save_mine')}</button>
                </div>
              </div>
            ) : null}

            <div className="grid gap-5 xl:grid-cols-[repeat(auto-fit,minmax(min(100%,max(11rem,30%)),1fr))]">
              {LANGUAGES.map((language) => (
                <fieldset key={language} className="flex min-w-0 flex-col gap-4">
                  <legend className="mb-3 text-14 font-semibold text-ink">{t(`driver_faqs.language_${language}`)}</legend>
                  {(['question', 'answer'] as const).map((part) => {
                    const field: TextField = `${part}_${language}`;
                    const value = editing.draft[field];
                    return (
                      <label key={field} className="flex flex-col gap-1.5">
                        <span className="flex flex-wrap justify-between gap-x-2">
                          <span className={label}>{t(`driver_faqs.${part}`)}</span>
                          <span className="font-mono text-11.5 text-ink-muted">{value.length}/{MAX[part]}</span>
                        </span>
                        <textarea className={input} lang={language} rows={part === 'question' ? 2 : 9} maxLength={MAX[part]} readOnly={locked} value={value} onChange={(event) => change({ [field]: event.target.value })} />
                        {theirs && theirs[field] !== value ? <Theirs text={theirs[field]} /> : null}
                      </label>
                    );
                  })}
                </fieldset>
              ))}
            </div>

            <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_140px]">
              <label className="flex flex-col gap-1.5">
                <span className={label}>{t('driver_faqs.alternates')}</span>
                <textarea className={input} lang="es" rows={3} readOnly={locked} value={editing.draft.alternates.join('\n')} onChange={(event) => change({ alternates: event.target.value.split('\n').slice(0, MAX.alternates) })} />
                <span className="text-12 text-ink-muted">{t('driver_faqs.alternates_help', { max: MAX.alternates })}</span>
                {theirs && !same(theirs.alternates, editing.draft.alternates) ? <Theirs text={theirs.alternates.join(' · ') || '—'} /> : null}
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={label}>{t('driver_faqs.order')}</span>
                <input className={input} type="number" min={0} max={9999} step={1} readOnly={locked} value={editing.draft.sort_order} onChange={(event) => change({ sort_order: Math.min(Math.max(Math.trunc(Number(event.target.value)) || 0, 0), 9999) })} />
                {theirs && theirs.sort_order !== editing.draft.sort_order ? <Theirs text={String(theirs.sort_order)} /> : null}
              </label>
            </div>

            {/* Nobody waits to be approved to be a passenger. */}
            {([['is_active', 'publish'], ['before_approval', 'before_approval']] as const).filter(([field]) => audience === 'driver' || field === 'is_active').map(([field, key]) => (
              <label key={field} className="flex items-start gap-2.5">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600" disabled={locked} checked={editing.draft[field]} onChange={(event) => change({ [field]: event.target.checked })} />
                <span className="flex flex-col">
                  <span className={label}>{t(`driver_faqs.${key}`)}</span>
                  <span className="text-12 text-ink-muted">{t(`driver_faqs.${key}_help`)}</span>
                </span>
              </label>
            ))}

            {problem ? <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-13 font-medium text-red-700 dark:text-red-400">{problem}</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={secondary} disabled={saving} onClick={() => go(null)}>{t('driver_faqs.close')}</button>
              {canWrite ? (
                <button type="submit" className={primary} disabled={saving || !dirty || !!theirs || !TOPIC.test(editing.draft.topic) || (editing.draft.is_active && missingTexts(editing.draft).length > 0)}>
                  {t(saving ? 'driver_faqs.saving' : 'driver_faqs.save')}
                </button>
              ) : null}
            </div>
            {editing.draft.is_active && missingTexts(editing.draft).length > 0 ? <p className="text-right text-12.5 text-ink-muted">{t('driver_faqs.error_faq_incomplete')}</p> : null}
          </form>
        )}
      </div>

      <AdminConfirmModal
        open={leaveTo !== null}
        variant="warning"
        title={t('driver_faqs.leave_title')}
        message={t(bringsBack ? 'driver_faqs.history_replace_body' : 'driver_faqs.leave_body')}
        confirmLabel={t(bringsBack ? 'driver_faqs.history_replace_confirm' : 'driver_faqs.leave_confirm')}
        cancelLabel={t('driver_faqs.leave_stay')}
        onCancel={() => setLeaveTo(null)}
        onConfirm={() => (leaveTo === 'driver' || leaveTo === 'rider' ? onAudience(leaveTo) : show(leaveTo === 'list' ? null : leaveTo))}
      />
    </div>
  );
}
