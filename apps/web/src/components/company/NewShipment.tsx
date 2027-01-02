'use client';

// A new shipment of one business (TG-446), from its first field to the answer of the server. All that is
// written and every answer live here: with another business, or another person, this is another one
// (the page gives it a key), so nothing of the first stays and a late answer has nowhere to go.

import { useCallback, useEffect, useRef, useState } from 'react';
import { businessDeliveryService, businessService, type BusinessQuote, type MyBusiness, type SettledRequest } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { ServiceTypeSlug } from '@tricigo/types';
import { formatTRC, newRequestId } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Button, ButtonLink } from '@/components/ui/Button';
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { useRead } from '@/lib/useRead';
import { useAddressPoint, type AddressPoint } from './AddressPoint';
import { bookedParcel, emptyParcel, type ParcelFields } from './parcelDetails';
import { ShipmentConfirm } from './ShipmentConfirm';
import { ShipmentDestination } from './ShipmentDestination';
import { codeOf, isOtherShipment, isRefusal, NO_LONGER_ALLOWED, PLACE_CHANGED, PRICE_IS_OVER, shipmentErrorKey } from './shipmentErrors';
import { ShipmentForm } from './ShipmentForm';
import { forgetRequest, keepRequest, settle, type ShipmentRequest } from './shipmentRequest';

const STEPS = ['parcel', 'destination', 'confirm'] as const;
type Step = (typeof STEPS)[number];
/** A shipment that is asked for again: a draft, that nobody confirmed. */
export interface ShipmentDraft { fields: ParcelFields; address: string; point: AddressPoint | null }

export function NewShipment({ userId, business, kept, draft, onWritten, onHeld, onBooked, onStale }: {
  userId: string;
  business: Pick<MyBusiness, 'id' | 'name'> & { role?: MyBusiness['role'] };
  /** One that was confirmed in this tab and has no answer yet. */
  kept: ShipmentRequest | null;
  draft: ShipmentDraft | null;
  /** Something of this shipment was written or chosen, in any of its steps. */
  onWritten: () => void;
  /** While a confirmation is on its way, or without an answer, the page stays with this business. */
  onHeld: (held: boolean) => void;
  onBooked: (rideId: string) => void;
  /** What the page knows of this person is old: a permission, or a shipment in progress. */
  onStale: () => void;
}) {
  const { t } = useTranslation('web');
  const places = useRead(business.id, businessService.getPickups, { refresh: 'tab' });
  const [fields, setFields] = useState<ParcelFields>(kept?.form.fields ?? draft?.fields ?? emptyParcel);
  const at = useAddressPoint(kept?.form.point ?? draft?.point ?? null, onWritten);
  /** The destination as it was accepted, with its street. */
  const [dropoff, setDropoff] = useState<AddressPoint | null>(kept?.form.point ?? null);
  const [service, setService] = useState<ServiceTypeSlug | null>(kept?.form.service ?? null);
  const [step, setStep] = useState<Step>(kept ? 'confirm' : 'parcel');
  const [round, setRound] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(kept?.closed ? 'business_shipment.error.request_closed' : null);
  const [unanswered, setUnanswered] = useState<ShipmentRequest | null>(kept?.closed ? null : kept);
  const [sending, setSending] = useState(false);
  const once = useOneAtATime();

  // It was settled while another shipment was on the page: what was written is here now.
  const settledKey = kept?.closed ? kept.key : null;
  const wasWritten = useRef(onWritten);
  useEffect(() => {
    if (!settledKey) return;
    forgetRequest(settledKey);
    wasWritten.current();
  }, [settledKey]);

  const held = sending || unanswered !== null;
  useEffect(() => { onHeld(held); }, [held, onHeld]);
  useEffect(() => () => onHeld(false), [onHeld]);

  // The title of a step takes the focus when it replaces another one.
  const title = useRef<HTMLHeadingElement>(null);
  const noAnswer = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const view = unanswered ? 'unanswered' : step;
  const ready = places.data !== undefined;
  // A draft takes the place of the shipment whose button had it.
  const takesFocus = draft !== null;
  useEffect(() => {
    const target = title.current ?? noAnswer.current;
    if (!target) return;
    if (moved.current || takesFocus) target.focus();
    moved.current = true;
  }, [view, ready, takesFocus]);
  const go = useCallback((next: Step) => { setRefusal(null); setStep(next); }, []);

  // With one place there is nothing to choose. Only when the form opens: never the one that is left in the name of another.
  const offered = useRef(fields.pickupId !== '');
  useEffect(() => {
    if (!places.data || offered.current) return;
    offered.current = true;
    const [only, ...others] = places.data;
    if (only && !others.length) setFields((now) => (now.pickupId ? now : { ...now, pickupId: only.id }));
  }, [places.data]);

  const pickup = places.data?.find((place) => place.id === fields.pickupId);
  // Its place is out of use: never another one in its name. What was written of the parcel is still good.
  useEffect(() => {
    if (!places.data || pickup || !fields.pickupId || held) return;
    setFields((now) => ({ ...now, pickupId: '' }));
    setRefusal('business_shipment.error.place_gone');
    setStep('parcel');
  }, [places.data, pickup, fields.pickupId, held]);

  /** The end of a request without an answer: the shipment there is, or none, and then nothing can book it any more. */
  const finish = async (request: ShipmentRequest): Promise<SettledRequest['result']> => {
    const settled = await settle({ businessId: request.business.id, key: request.key });
    if (settled.result === 'closed') {
      // Back to the form with all of it, also in a page that was loaded again.
      onWritten();
      setUnanswered(null);
    } else {
      onBooked(settled.ride_id);
    }
    return settled.result;
  };

  /** The same key and the same data each time: the server gives back the shipment there is. */
  const send = (request: ShipmentRequest) => once(async () => {
    setSending(true);
    setRefusal(null);
    keepRequest(request);
    try {
      const booked = await businessDeliveryService.book(request.key, request.quoteId, request.parcel);
      forgetRequest(request.key);
      onBooked(booked.ride_id);
    } catch (err) {
      console.error('Shipment not confirmed:', err);
      if (!isRefusal(err)) {
        setUnanswered(request);
        return;
      }
      // Nothing was booked with this one: the next confirmation is another request. That is the word of the server about
      // its key if it was sent once. Of one that was sent before, the first one may still arrive.
      if (unanswered) {
        try {
          if (await finish(request) === 'booked') return;
        } catch (failed) {
          console.error('Could not close the request:', failed);
          setRefusal('business_shipment.error.network');
          return;
        }
      } else {
        forgetRequest(request.key);
      }
      setRefusal(shipmentErrorKey(err));
      const code = codeOf(err);
      if (PRICE_IS_OVER.includes(code)) setRound((n) => n + 1);
      if (PLACE_CHANGED.includes(code)) void places.reload();
      // The page looks for the one there is: another shipment, or this same one with other data.
      if (NO_LONGER_ALLOWED.includes(code) || isOtherShipment(err) || code === 'BUSINESS_REQUEST_CHANGED' || code === 'BUSINESS_PENDING_LIMIT') onStale();
    } finally {
      setSending(false);
    }
  });

  const confirm = (quote: BusinessQuote, of: ServiceTypeSlug) => {
    if (!dropoff) return;
    void send({
      userId,
      business: { id: business.id, name: business.name },
      key: newRequestId(),
      askedAt: Date.now(),
      quoteId: quote.quote_id,
      fareCup: quote.fare_cup,
      parcel: bookedParcel(fields, dropoff),
      form: { fields, point: dropoff, service: of },
    });
  };

  /** Goes back without asking for it. Only the server knows whether there is one, also one that ended meanwhile. */
  const leave = (request: ShipmentRequest) => once(async () => {
    setSending(true);
    setRefusal(null);
    try {
      await finish(request);
    } catch (err) {
      console.error('Could not look for the shipment:', err);
      setRefusal('business_shipment.error.network');
    } finally {
      setSending(false);
    }
  });

  if (unanswered) {
    return (
      <div ref={noAnswer} tabIndex={-1}>
        <StateMessage icon="clock" title={t('business_shipment.unanswered')} description={t('business_shipment.unanswered_text', { price: formatTRC(unanswered.fareCup) })}>
          <div className={styles.fields}>
            {refusal && <FormMessage tone="error">{t(refusal)}</FormMessage>}
            <Button look="primary" wide busy={sending} onClick={() => { void send(unanswered); }}>{t(sending ? 'business_shipment.checking' : 'business_shipment.check')}</Button>
            <Button wide disabled={sending} onClick={() => { void leave(unanswered); }}>{t('business_shipment.leave')}</Button>
          </div>
        </StateMessage>
      </div>
    );
  }
  if (places.failed) return <WebErrorState compact title={t('business_shipment.places_error')} onRetry={places.reload} retrying={places.busy} />;
  if (places.data === undefined) return <WebSkeletonRows count={3} />;
  if (!places.data?.length) {
    return (
      <StateMessage icon="pin" title={t('business_shipment.no_places')} description={t(business.role === 'admin' ? 'business_shipment.no_places_admin' : 'business_shipment.no_places_employee')}>
        {business.role === 'admin' && <ButtonLink look="primary" href="/profile/corporate">{t('business_shipment.add_place')}</ButtonLink>}
      </StateMessage>
    );
  }

  return (
    <>
      <div className={styles.pageNotice}>
        <p className={styles.text}>{t('business_shipment.step', { step: STEPS.indexOf(step) + 1, of: STEPS.length })}</p>
        <h2 ref={title} tabIndex={-1} className={styles.companyName}>
          {step === 'parcel' ? t('business_shipment.step_parcel') : step === 'destination' ? t('business_shipment.step_destination') : t('business_shipment.step_confirm')}
        </h2>
        {draft && step === 'parcel' && <p className={styles.text}>{t('business_shipments.repeating')}</p>}
        {step !== 'confirm' && refusal && <FormMessage tone="error">{t(refusal)}</FormMessage>}
      </div>
      {step === 'parcel' || !pickup ? (
        <ShipmentForm places={places.data} fields={fields} onChange={(next) => { onWritten(); setRefusal(null); setFields(next); }} onContinue={() => go('destination')} />
      ) : step === 'destination' || !dropoff ? (
        <ShipmentDestination pickup={pickup} before={draft} at={at} fields={fields} onChange={(next) => { onWritten(); setFields(next); }} onBack={() => go('parcel')} onContinue={(point) => { setDropoff(point); go('confirm'); }} />
      ) : (
        <ShipmentConfirm
          userId={userId}
          businessId={business.id}
          pickup={pickup}
          dropoff={dropoff}
          fields={fields}
          service={service}
          onService={(slug) => { onWritten(); setRefusal(null); setService(slug); }}
          round={round}
          sending={sending}
          refusal={refusal && t(refusal)}
          onEdit={go}
          onConfirm={confirm}
          onNotAllowed={onStale}
        />
      )}
    </>
  );
}
