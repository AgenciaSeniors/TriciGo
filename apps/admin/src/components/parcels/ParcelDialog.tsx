'use client';

// What the team decides about a parcel a driver could not deliver (00873, TG-447). One window per decision, bound to
// the state that was on the page: if the parcel moved meanwhile, the server refuses and the list is read again.

import { useEffect, useId, useState } from 'react';
import { AppError, businessParcelService, type OpenParcel, type ReturnQuote } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { useToast } from '@/components/ui/AdminToast';
import { isReasonValid } from '@/lib/actionReason';

export type ParcelAction = 'return' | 'support' | 'hold' | 'instructions' | 'take';

/** What each state lets the team do. The server has the same rules. */
export function parcelActions(parcel: OpenParcel): ParcelAction[] {
  // On its way back within a minute: nothing to decide.
  if (parcel.return_status === 'authorized') return [];
  const back: ParcelAction[] = parcel.kind === 'delivery' ? ['return'] : [];
  switch (parcel.state) {
    case 'at_door': return ['support'];
    case 'waiting': return [...back, 'support'];
    case 'support': return [...back, 'hold', 'take', 'instructions'];
    case 'held': return [...back, 'take', 'instructions', 'support'];
  }
}

/** One of the list, or one on its way that nobody reported in the app. */
type DecidedParcel = Pick<OpenParcel, 'ride_id' | 'reason' | 'instructions'> & { state: OpenParcel['state'] | 'on_board'; business_name?: string };

/** The shop still has its half hour, or not: the server knows. Here, whether that rule is about this parcel. */
const shopDecidesFirst = (parcel: DecidedParcel) => parcel.reason === 'nobody_there' || parcel.reason === 'refused';

export function ParcelDialog({ parcel, action, onClose, onChanged }: {
  parcel: DecidedParcel;
  action: ParcelAction;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const id = useId();
  const [reason, setReason] = useState('');
  const [instructions, setInstructions] = useState(action === 'instructions' ? parcel.instructions ?? '' : '');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  /** What the return costs now. Asked again when the price or the balance turned out to be others. */
  const [quote, setQuote] = useState<ReturnQuote | 'failed' | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (action !== 'return') return;
    let here = true;
    setQuote(null);
    businessParcelService.quoteReturn(parcel.ride_id).then((now) => { if (here) setQuote(now); }, () => { if (here) setQuote('failed'); });
    return () => { here = false; };
  }, [action, parcel.ride_id, asked]);

  const price = quote && quote !== 'failed' ? quote : null;
  const writes = action === 'hold' || action === 'instructions' || action === 'support';
  const mustWrite = action === 'hold' || action === 'instructions';
  const ready = isReasonValid(reason) && (!mustWrite || instructions.trim() !== '') && (action !== 'return' || (price !== null && price.missing_cup === 0));

  const run = (): Promise<unknown> => {
    const why = reason.trim();
    const tell = instructions.trim() || null;
    switch (action) {
      case 'return': return businessParcelService.ops.authorizeReturn(parcel.ride_id, price!.fare_cup, why, agreed);
      case 'take': return businessParcelService.ops.take(parcel.ride_id, parcel.state, why);
      case 'hold': return businessParcelService.ops.update(parcel.ride_id, parcel.state, 'held', tell, why);
      case 'support': return businessParcelService.ops.update(parcel.ride_id, parcel.state, 'support', tell, why);
      case 'instructions': return businessParcelService.ops.update(parcel.ride_id, parcel.state, parcel.state === 'held' ? 'held' : 'support', tell, why);
    }
  };
  const send = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setRefusal(null);
    try {
      await run();
      showToast('success', t(`parcels.${action}_done`));
      onClose();
      onChanged();
    } catch (err) {
      const code = err instanceof AppError ? err.code : '';
      onChanged();
      if (code === 'PARCEL_CHANGED') {
        showToast('warning', getErrorMessage(err), 8000);
        onClose();
        return;
      }
      if (action === 'return') setAsked((n) => n + 1);
      // Without an answer it may be done: the list, read again, says it.
      setRefusal(err instanceof AppError && err.statusCode === 400 ? getErrorMessage(err) : t('parcels.no_answer'));
    } finally {
      setBusy(false);
    }
  };

  const area = 'w-full rounded-lg border border-line-strong bg-surface p-3 text-base text-ink placeholder:text-ink-subtle disabled:opacity-60 sm:text-sm';
  return (
    <AdminDialog
      open
      title={t(`parcels.${action}`)}
      eyebrow={parcel.business_name}
      description={t(parcel.state === 'on_board' ? 'parcels.support_on_board_text' : `parcels.${action}_text`)}
      onClose={onClose}
      busy={busy}
      size="lg"
      actions={
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t('common.cancel')}</DialogButton>
          <DialogButton tone="primary" onClick={() => { void send(); }} disabled={busy || !ready}>
            {action === 'return' && price ? t('parcels.return_confirm_price', { price: formatCUP(price.fare_cup) }) : t(`parcels.${action}_confirm`)}
          </DialogButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {action === 'return' && (
          <div aria-live="polite" className="rounded-lg border border-line bg-surface-sunken/60 p-3 text-sm">
            {quote === 'failed' ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>{t('parcels.quote_failed')}</p>
                <DialogButton onClick={() => setAsked((n) => n + 1)}>{t('common.retry')}</DialogButton>
              </div>
            ) : !price ? (
              <p className="text-ink-muted">{t('parcels.quote_loading')}</p>
            ) : (
              <>
                <dl className="grid gap-1.5">
                  {[
                    [t('parcels.quote_price'), price.fare_cup],
                    [t('parcels.quote_covered'), price.covered_cup],
                    [t('parcels.quote_owed'), price.uncovered_cup],
                    [t('parcels.pending_now'), price.owed_cup + price.committed_cup],
                    [t('parcels.limit'), price.limit_cup],
                  ].map(([name, cup]) => (
                    <div key={name as string} className="flex flex-wrap justify-between gap-x-4">
                      <dt className="text-ink-muted">{name}</dt>
                      <dd className="font-medium">{formatCUP(cup as number)}</dd>
                    </div>
                  ))}
                </dl>
                {price.missing_cup > 0 && <p className="mt-3 font-medium text-red-700 dark:text-red-400">{t('parcels.quote_missing', { amount: formatCUP(price.missing_cup) })}</p>}
              </>
            )}
          </div>
        )}
        {action === 'return' && shopDecidesFirst(parcel) && (
          <div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ink">
              <input type="checkbox" className="h-5 w-5 shrink-0" checked={agreed} disabled={busy} aria-describedby={`${id}-agreed`} onChange={(e) => setAgreed(e.target.checked)} />
              <span>{t('parcels.agreed')}</span>
            </label>
            <p id={`${id}-agreed`} className="text-xs text-ink-muted">{t('parcels.agreed_hint')}</p>
          </div>
        )}
        {writes && (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-tell`} className="text-sm font-medium text-ink">{t(mustWrite ? 'parcels.tell' : 'parcels.tell_optional')}</label>
            <textarea id={`${id}-tell`} className={area} rows={3} maxLength={500} value={instructions} disabled={busy} aria-describedby={`${id}-tell-hint`} onChange={(e) => setInstructions(e.target.value)} />
            <p id={`${id}-tell-hint`} className="text-xs text-ink-muted">{t('parcels.tell_hint')}</p>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-reason`} className="text-sm font-medium text-ink">{t(action === 'take' ? 'parcels.take_reason' : 'parcels.reason')}</label>
          <textarea id={`${id}-reason`} className={area} rows={2} maxLength={500} value={reason} disabled={busy} aria-describedby={`${id}-reason-hint`} onChange={(e) => setReason(e.target.value)} />
          <p id={`${id}-reason-hint`} className="text-xs text-ink-muted">{t('parcels.reason_hint')}</p>
        </div>
        {refusal && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{refusal}</p>}
      </div>
    </AdminDialog>
  );
}
