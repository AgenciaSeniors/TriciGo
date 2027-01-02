'use client';

// What drivers ask La Piquera (00801), and passengers the assistant of their app (00886), and what it
// answered (TG-38). Read only, for admins, operators and marketing: with the figures the person saw, the
// official text that was used, what was read of the account and what they did with the card. The texts
// are kept for 90 days.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, MessageCircle, MessagesSquare, ShieldQuestion, ThumbsDown } from 'lucide-react';
import { AppError, ASSISTANT_UNAVAILABLE, assistantService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { AssistantAudience, AssistantConversationFilter, AssistantVoice, PanelAssistantConversation, PanelAssistantStats, PanelAssistantTurn } from '@tricigo/types';
import { ASSISTANT_CHARACTERS, getErrorMessage, isAssistantCharacter, RIDER_CHARACTERS } from '@tricigo/utils';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { DataTablePagination } from '@/components/data/DataTablePagination';
import { FilterBar } from '@/components/data/FilterBar';
import { PageTitle } from '@/components/panel/PageTitle';
import { AppTabs } from '@/components/ui/AppTabs';
import { TestChip } from '@/components/ui/TestChip';
import { formatAdminDate } from '@/lib/formatDate';

const PAGE_SIZE = 20;
const DAYS = [7, 30, 90] as const;
const FILTERS: readonly AssistantConversationFilter[] = ['all', 'not_helped', 'fallback', 'failed', 'proposal'];

const nameOf = (character: AssistantVoice) => [...ASSISTANT_CHARACTERS, ...RIDER_CHARACTERS].find((one) => one.id === character)?.name ?? 'TriciGo';
/** The texts that name the driver have another one for the passenger. */
const textOf = (audience: AssistantAudience, key: string) => `assistant_page.${audience === 'rider' ? 'rider_' : ''}${key}`;
/** A question costs a fraction of a cent: two decimals would say 0.00. */
const usd = (micro: number) => {
  const digits = micro > 0 && micro < 10_000 ? 4 : 2;
  return `US$ ${(micro / 1_000_000).toLocaleString('es-CU', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)} %` : '0 %');

function Face({ character, size }: { character: AssistantVoice; size: number }) {
  // The panel has the pictures of the drivers' four; the passengers' are only in their app.
  if (!isAssistantCharacter(character)) {
    return <span aria-hidden className="flex shrink-0 items-center justify-center self-start rounded-xl bg-surface-sunken text-ink-muted" style={{ width: size, height: size }}><MessageCircle size={size / 2} /></span>;
  }
  return <img src={`/assistant/${character}.webp`} alt="" width={size} height={size} className="shrink-0 self-start rounded-xl" />;
}

export default function AssistantPage() {
  const [audience, setAudience] = useState<AssistantAudience>('driver');
  return (
    <div className="flex flex-col gap-5">
      <AppTabs value={audience} onChange={setAudience} />
      {/* Another app is another page: no filter, search or open conversation goes with it. */}
      <Conversations key={audience} audience={audience} />
    </div>
  );
}

function Conversations({ audience }: { audience: AssistantAudience }) {
  const { t } = useTranslation('admin');
  const [days, setDays] = useState<(typeof DAYS)[number]>(30);
  const [stats, setStats] = useState<PanelAssistantStats | null>(null);
  const [filter, setFilter] = useState<AssistantConversationFilter>('all');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<PanelAssistantConversation[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<PanelAssistantConversation | null>(null);
  const listRead = useRef(0);

  const message = useCallback((err: unknown) => (err instanceof AppError && err.code === ASSISTANT_UNAVAILABLE ? t('assistant_page.unavailable') : getErrorMessage(err)), [t]);

  useEffect(() => {
    let current = true;
    assistantService.getStats(days, audience).then((next) => { if (current) setStats(next); }).catch(() => { if (current) setStats(null); });
    return () => { current = false; };
  }, [audience, days]);
  useEffect(() => {
    const id = setTimeout(() => { setTerm(search); setPage(0); }, 350);
    return () => clearTimeout(id);
  }, [search]);

  const load = useCallback(() => {
    const read = ++listRead.current;
    setRows(null);
    setError(null);
    assistantService.listConversations({ audience, filter, search: term, page, pageSize: PAGE_SIZE })
      .then((next) => {
        if (read !== listRead.current) return;
        setRows(next.rows);
        setTotal(next.total);
      })
      .catch((err: unknown) => { if (read === listRead.current) setError(message(err)); });
  }, [audience, filter, message, page, term]);
  useEffect(load, [load]);

  const spent = stats && stats.capMicroUsd > 0 ? Math.min((stats.spentMicroUsd / stats.capMicroUsd) * 100, 100) : 0;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <PageTitle eyebrow={t('assistant_page.eyebrow')}>{t('sidebar.assistant')}</PageTitle>
          <p className="mt-2 text-13.5 leading-relaxed text-ink-muted">{t(textOf(audience, 'intro'))}</p>
          {stats ? (
            <p className="mt-2 text-13.5 font-medium text-ink">
              {t(['on', 'test'].includes(stats.mode) ? `assistant_page.mode_${stats.mode}` : 'assistant_page.mode_off')} {t(textOf(audience, 'daily_limit'), { count: stats.dailyLimit })}
            </p>
          ) : null}
          {stats && ['on', 'test'].includes(stats.mode) && !stats.providerReady ? (
            <p className="mt-2 flex items-start gap-2 text-13.5 font-medium text-amber-800 dark:text-amber-400">
              <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />{t('assistant_page.provider_down')}
            </p>
          ) : null}
        </div>
        <div role="group" aria-label={t('assistant_page.period')} className="flex max-w-full flex-wrap gap-1 rounded-xl border border-line bg-surface-elevated p-1">
          {DAYS.map((option) => (
            <button key={option} type="button" aria-pressed={days === option} onClick={() => setDays(option)} className={`rounded-lg px-3 py-1.5 text-12.5 font-medium ${days === option ? 'bg-ink text-surface' : 'text-ink-muted hover:text-ink'}`}>
              {t('assistant_page.days', { count: option })}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard icon={MessageCircle} label={t('assistant_page.kpi_questions')} value={String(stats?.questions ?? '—')} hint={t(textOf(audience, 'kpi_questions_hint'), { count: stats?.drivers ?? 0 })} />
        <KpiCard icon={CheckCircle2} tone="success" label={t('assistant_page.kpi_confirmed')} value={String(stats?.confirmed ?? '—')} hint={t('assistant_page.kpi_confirmed_hint', { count: stats?.proposals ?? 0 })} />
        <KpiCard icon={ThumbsDown} label={t('assistant_page.kpi_not_helped')} value={String(stats?.notHelped ?? '—')} hint={t('assistant_page.kpi_not_helped_hint', { count: stats?.helped ?? 0 })} />
        <KpiCard icon={ShieldQuestion} label={t('assistant_page.kpi_fallbacks')} value={String(stats?.fallbacks ?? '—')} hint={t('assistant_page.kpi_fallbacks_hint', { share: percent(stats?.fallbacks ?? 0, stats?.questions ?? 0) })} />
        <KpiCard icon={AlertTriangle} tone={stats?.failures ? 'warning' : 'default'} label={t('assistant_page.kpi_failures')} value={String(stats?.failures ?? '—')} hint={t('assistant_page.kpi_failures_hint', { share: percent(stats?.failures ?? 0, stats?.questions ?? 0) })} />
      </div>
      {stats ? (
        <div className="admin-card flex flex-col gap-2 p-4">
          <p className="flex flex-wrap justify-between gap-x-4 text-13.5 text-ink">
            <span className="font-medium">{t('assistant_page.spent', { spent: usd(stats.spentMicroUsd), cap: usd(stats.capMicroUsd) })}</span>
            <span className="text-ink-muted">{t('assistant_page.spent_help')}</span>
          </p>
          <div role="progressbar" aria-label={t('assistant_page.spent_label')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(spent)} className="h-2 overflow-hidden rounded-full bg-surface-sunken">
            <div className={`h-full rounded-full ${spent >= 80 ? 'bg-amber-600' : 'bg-emerald-600'}`} style={{ width: `${spent}%` }} />
          </div>
        </div>
      ) : null}

      <FilterBar
        tabs={FILTERS.map((id) => ({ id, label: t(`assistant_page.filter_${id}`) }))}
        activeTab={filter}
        onTabChange={(id) => { setFilter(id); setPage(0); }}
        search={{ value: search, onChange: setSearch, placeholder: t(textOf(audience, 'search')) }}
      />

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <section className="admin-card overflow-hidden" aria-label={t('assistant_page.list_label')}>
          {error ? (
            <DataEmptyState icon={MessagesSquare} tone="danger" title={t('assistant_page.load_error')} body={error} action={{ label: t('common.retry'), onClick: load }} />
          ) : !rows ? (
            <div className="space-y-2 p-4">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-surface-sunken" />)}</div>
          ) : !rows.length ? (
            <DataEmptyState icon={MessagesSquare} title={t(term || filter !== 'all' ? 'assistant_page.nothing_found' : 'assistant_page.empty')} body={term || filter !== 'all' ? undefined : t(textOf(audience, 'empty_body'))} />
          ) : (
            <>
              <ul className="divide-y divide-line">
                {rows.map((row) => {
                  const current = open?.conversation_id === row.conversation_id;
                  return (
                    <li key={row.conversation_id}>
                      <button type="button" aria-current={current || undefined} onClick={() => setOpen(row)} className={`flex w-full gap-3 px-4 py-3 text-left transition-colors ${current ? 'bg-surface-sunken' : 'hover:bg-surface-sunken/60'}`}>
                        <Face character={row.character} size={40} />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex items-center gap-1.5 text-13.5 font-medium text-ink">
                            <span className="truncate">{row.driver_name?.trim() || t('assistant_page.no_name')}</span>{row.is_test ? <TestChip /> : null}
                          </span>
                          <span className="line-clamp-2 text-13 text-ink-muted">{row.last_question}</span>
                          <span className="flex flex-wrap gap-x-2 text-12 text-ink-muted">
                            <span>{t('assistant_page.with', { name: nameOf(row.character) })}</span>
                            <span>{t('assistant_page.questions', { count: row.turns })}</span>
                            <span>{formatAdminDate(row.last_turn_at)}</span>
                          </span>
                          {row.not_helped || row.fallbacks || row.failures ? (
                            <span className="flex flex-wrap gap-1.5 pt-1 text-11.5 font-medium">
                              {row.not_helped ? <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-red-700 dark:text-red-400">{t('assistant_page.filter_not_helped')}</span> : null}
                              {row.fallbacks ? <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-amber-800 dark:text-amber-400">{t('assistant_page.filter_fallback')}</span> : null}
                              {row.failures ? <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-ink-muted">{t('assistant_page.filter_failed')}</span> : null}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="border-t border-line px-4 py-3"><DataTablePagination state={{ page, pageSize: PAGE_SIZE, total }} onChange={(next) => setPage(next.page)} /></div>
            </>
          )}
        </section>
        {open ? <Conversation key={open.conversation_id} audience={audience} conversation={open} message={message} /> : (
          <div className="admin-card p-8"><DataEmptyState icon={MessagesSquare} title={t('assistant_page.choose')} body={t(textOf(audience, 'choose_body'))} /></div>
        )}
      </div>
    </div>
  );
}

function Conversation({ audience, conversation, message }: { audience: AssistantAudience; conversation: PanelAssistantConversation; message: (err: unknown) => string }) {
  const { t } = useTranslation('admin');
  const [turns, setTurns] = useState<PanelAssistantTurn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reads = useRef(0);
  const load = useCallback(() => {
    const read = ++reads.current;
    setError(null);
    assistantService.getTurns(conversation.conversation_id)
      .then((next) => { if (read === reads.current) setTurns(next); })
      .catch((err: unknown) => { if (read === reads.current) setError(message(err)); });
  }, [conversation.conversation_id, message]);
  useEffect(() => {
    load();
    return () => { reads.current += 1; };
  }, [load]);

  const character = nameOf(conversation.character);
  const name = conversation.driver_name?.trim() || t('assistant_page.no_name');
  const profile = audience === 'rider' ? conversation.user_id && `/users/${conversation.user_id}` : conversation.driver_profile_id && `/drivers/${conversation.driver_profile_id}`;
  const action = (offered: NonNullable<NonNullable<PanelAssistantTurn['answer']>['action']>) => t(`assistant_page.action_${offered.type === 'navigate' ? offered.screen : offered.type}`);
  return (
    <section className="admin-card flex min-w-0 flex-col gap-5 p-5 [overflow-wrap:anywhere]" aria-label={t('assistant_page.conversation_label')}>
      <header className="flex flex-wrap items-center gap-3">
        <Face character={conversation.character} size={48} />
        <div className="min-w-0">
          <h2 className="font-display text-title-lg font-semibold text-ink">
            {profile ? <Link className="hover:underline" href={profile}>{name}</Link> : name}
          </h2>
          <p className="text-13 text-ink-muted">{t('assistant_page.with', { name: character })} · {t(`assistant_page.language_${conversation.locale}`)}</p>
        </div>
      </header>
      {error ? <DataEmptyState icon={MessagesSquare} tone="danger" title={t('assistant_page.load_error')} body={error} action={{ label: t('common.retry'), onClick: load }} />
        : !turns ? <div className="h-40 animate-pulse rounded-xl bg-surface-sunken" />
          : (
            <ol className="flex flex-col gap-6">
              {turns.map((turn) => (
                <li key={turn.turn_id} className="flex flex-col gap-2">
                  <div className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-surface-sunken px-4 py-2.5 text-14 leading-relaxed text-ink">{turn.question}</div>
                  <div className="flex max-w-[92%] flex-col gap-2.5 rounded-2xl rounded-bl-md border border-line px-4 py-3">
                    {turn.answer ? (
                      <>
                        <p className="text-14 leading-relaxed text-ink">{turn.answer.text}</p>
                        {turn.answer.facts.length ? (
                          <dl className="flex flex-col gap-1 rounded-xl bg-surface-sunken px-3 py-2 text-13">
                            {turn.answer.facts.map((fact) => <div key={fact.id} className="flex flex-wrap justify-between gap-x-4"><dt className="text-ink-muted">{fact.label}</dt><dd className="font-medium text-ink">{fact.value}</dd></div>)}
                          </dl>
                        ) : null}
                        {turn.answer.source ? <p className="text-13 text-ink-muted">{t('assistant_page.source', { title: turn.answer.source.title })}</p> : null}
                        {turn.answer.action ? (
                          <p className="text-13 font-medium text-ink">
                            {t('assistant_page.offered', { action: action(turn.answer.action) })} {t(textOf(audience, `outcome_${turn.proposal_outcome ?? 'none'}`))}
                          </p>
                        ) : null}
                      </>
                    ) : <p className="text-14 text-ink-muted">{t(turn.state === 'open' ? 'assistant_page.state_open' : 'assistant_page.state_failed')}</p>}
                  </div>
                  <p className="flex flex-wrap gap-x-3 text-12 text-ink-muted">
                    <span>{formatAdminDate(turn.started_at)}</span>
                    {turn.used_tools.length ? <span>{t('assistant_page.read', { what: turn.used_tools.map((tool) => t(`assistant_page.tool_${tool}`)).join(', ') })}</span> : null}
                    {turn.outcome === 'fallback' ? <span className="font-medium text-amber-800 dark:text-amber-400">{t('assistant_page.fallback_note')}</span> : null}
                    {turn.helped === null ? null : <span className={turn.helped ? 'text-emerald-700 dark:text-emerald-400' : 'font-medium text-red-700 dark:text-red-400'}>{t(turn.helped ? 'assistant_page.helped' : 'assistant_page.filter_not_helped')}</span>}
                    {turn.cost_micro_usd ? <span>{usd(turn.cost_micro_usd)}</span> : null}
                  </p>
                </li>
              ))}
            </ol>
          )}
    </section>
  );
}
