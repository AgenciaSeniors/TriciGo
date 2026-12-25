'use client';

import { useState } from 'react';
import { incidentService, rideService, trustedContactService, useRideGuestLabel } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { IncidentReport, Ride } from '@tricigo/types';
import { formatPhoneForDisplay } from '@tricigo/utils';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Fields, SelectField } from '@/components/ui/Field';
import { Card, Group, List, Row } from '@/components/ui/Group';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { rememberRideShared, rideShareText, shareOrCopy } from '@/lib/rideShare';
import { supportReportHref } from '@/lib/supportReport';
import { useRead, type Read } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { useShownAddress } from '@/lib/useShownAddress';

const EMERGENCY_NUMBERS = [
  { labelKey: 'safety.police_number', href: 'tel:106' },
  { labelKey: 'safety.ambulance_number', href: 'tel:104' },
  { labelKey: 'safety.fire_number', href: 'tel:105' },
];
const TIPS = ['web.safety_tip_1', 'web.safety_tip_2', 'web.safety_tip_3', 'web.safety_tip_4'];
const STATUS_TONES: Record<string, BadgeTone> = { open: 'orange', investigating: 'amber', resolved: 'green' };
/** The newest reports, before asking for the rest. */
const FIRST_REPORTS = 5;

export default function SafetyPage() {
  const { t } = useTranslation();
  const { userId } = useSessionUserId();
  // The ride can start or end while the page is open in another tab.
  const rides = useRead(userId, async (id) => (await rideService.getActiveRides(id)).filter((ride) => ride.customer_id === id), { refresh: true });
  const [chosenRide, setChosenRide] = useState('');
  const ride = rides.data?.find(({ id }) => id === chosenRide) ?? rides.data?.[0] ?? null;

  return (
    <AccountPage title={t('web.safety')}>
      {/* First: whoever opens this page in trouble has nothing to read before the call. */}
      <Group title={t('web:account.emergency_calls')}>
        <List>
          {EMERGENCY_NUMBERS.map(({ labelKey, href }) => <Row key={href} icon="phoneCall" danger title={t(labelKey)} href={href} />)}
        </List>
      </Group>
      <Group title={t('web.sos_button')}>
        <Card padded><p className={styles.text}>{t('web.sos_description')}</p></Card>
      </Group>
      <ContactsGroup userId={userId} />
      <ShareGroup userId={userId} rides={rides} ride={ride} onChoose={setChosenRide} />
      <ReportsGroup userId={userId} ride={ride} />
      <Group title={t('web.safety_tips')}>
        <Card padded>
          <ul className={styles.bullets}>{TIPS.map((key) => <li key={key}>{t(key)}</li>)}</ul>
        </Card>
      </Group>
    </AccountPage>
  );
}

/**
 * The trusted contacts, emergency ones marked. They are one list in the
 * database (trusted_contacts) and the one the SOS reads; the page used to show
 * the emergency contact apart, as if it were something else (TG-136).
 */
function ContactsGroup({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const contacts = useRead(userId, (id) => trustedContactService.getContacts(id));
  const list = contacts.data;
  return (
    <Group title={t('web.trusted_contacts')}>
      {contacts.failed ? (
        <WebErrorState compact title={t('web:account.contacts_load_error')} onRetry={contacts.reload} retrying={contacts.busy} />
      ) : !list ? (
        <WebSkeletonRows count={2} />
      ) : list.length === 0 ? (
        <CardMessage action={<ButtonLink small href="/profile/trusted-contacts">{t('web.add_contact_button')}</ButtonLink>}>
          {t('web.trusted_contacts_hint')}
        </CardMessage>
      ) : (
        <List>
          {list.map((contact) => (
            <Row
              key={contact.id}
              icon="person"
              title={contact.name}
              detail={formatPhoneForDisplay(contact.phone)}
              state={contact.is_emergency && <Badge tone="red">{t('web.emergency')}</Badge>}
            />
          ))}
          <Row icon="pencil" title={t('web.manage_contacts')} href="/profile/trusted-contacts" />
        </List>
      )}
    </Group>
  );
}

function ShareGroup({ userId, rides, ride, onChoose }: { userId: string | null; rides: Read<Ride[]>; ride: Ride | null; onChoose: (id: string) => void }) {
  const { t } = useTranslation();
  const guest = useRideGuestLabel(ride, userId, true);
  const { shownAddress } = useShownAddress();
  const [sharing, setSharing] = useState(false);
  // Of one ride: when that one ends and another takes its place, "Enlace copiado" is not about it.
  const [message, setMessage] = useState<{ rideId: string; tone: 'error' | 'success'; text: string; url?: string } | null>(null);
  const nameOf = (ride: Ride) => `${t(ride.requester_rides_along === false ? 'web:guest_ride.guest_ride' : 'web:guest_ride.own_ride')} · ${shownAddress(ride.dropoff_address)}`;

  async function share(shared: Ride) {
    const rideId = shared.id;
    setSharing(true);
    setMessage(null);
    try {
      const token = await rideService.getShareTokenForRide(rideId) || await rideService.generateShareToken(rideId);
      const url = buildShareUrl(token);
      const outcome = await shareOrCopy({ title: 'TriciGo', text: rideShareText(t, shared, guest.name, url), copyText: url });
      // Closing the share sheet is not a failure.
      if (outcome === 'canceled') return;
      if (outcome === 'copied') setMessage({ rideId, tone: 'success', text: t('web.share_trip_copied') });
      // Safari refuses both when the link took too long: it stays on screen to copy by hand, as in /track.
      if (outcome === 'failed') setMessage({ rideId, tone: 'error', text: t('web:track.share_link_manual'), url });
      // The ride screen offers "Dejar de compartir" once the rider shared (TG-18, point 7).
      rememberRideShared(rideId);
    } catch (err) {
      console.error('Error sharing the ride:', err);
      setMessage({ rideId, tone: 'error', text: t('web:account.share_error') });
    } finally {
      setSharing(false);
    }
  }

  return (
    <Group title={t('web.share_trip')}>
      {rides.failed ? (
        <WebErrorState compact title={t('web:account.ride_load_error')} onRetry={rides.reload} retrying={rides.busy} />
      ) : (
        <Card padded>
          <Fields>
            <p className={styles.text}>
              {t('web.share_trip_desc')}
              {rides.data && !ride && <> {t('web.share_trip_inactive')}</>}
            </p>
            {/* Which one: the list is read again on its own, and the one that was here can have ended. */}
            {ride && rides.data!.length === 1 && <p className={styles.textStrong}>{nameOf(ride)}</p>}
            {ride && rides.data!.length > 1 && (
              <SelectField
                id="share-ride"
                label={t('web:account.share_which')}
                value={ride.id}
                disabled={sharing}
                onChange={(event) => { onChoose(event.target.value); setMessage(null); }}
              >
                {rides.data!.map((option) => (
                  <option key={option.id} value={option.id}>{nameOf(option)}</option>
                ))}
              </SelectField>
            )}
            {ride && (
              <div>
                <Button look="primary" wide busy={sharing} onClick={() => { void share(ride); }}>
                  {sharing ? t('web.share_trip_sharing') : t('web.share_now')}
                </Button>
                {message?.rideId === ride.id && (
                  <FormMessage tone={message.tone}>
                    {message.text}
                    {message.url && <span style={{ display: 'block', marginTop: '0.375rem', userSelect: 'all', overflowWrap: 'anywhere' }}>{message.url}</span>}
                  </FormMessage>
                )}
              </div>
            )}
          </Fields>
        </Card>
      )}
    </Group>
  );
}

function ReportsGroup({ userId, ride }: { userId: string | null; ride: Ride | null }) {
  const { t, i18n } = useTranslation();
  const reports = useRead(userId, (id) => incidentService.getMyIncidents(id), { refresh: true });
  const [all, setAll] = useState(false);
  const list = reports.data;

  const row = (report: IncidentReport) => (
    <Row
      key={report.id}
      title={t(`web.incident_type_${report.type}`, { defaultValue: report.type })}
      detail={formatProfileDate(report.created_at, i18n.language)}
      end={
        <Badge tone={STATUS_TONES[report.status] ?? 'neutral'}>
          {t(`web.incident_status_${report.status}`, { defaultValue: report.status })}
        </Badge>
      }
    />
  );

  return (
    <Group title={t('web.my_reports')}>
      <div className={styles.stack}>
        {reports.failed ? (
          <WebErrorState compact title={t('web:account.reports_load_error')} onRetry={reports.reload} retrying={reports.busy} />
        ) : !list ? (
          <WebSkeletonRows count={1} />
        ) : list.length === 0 ? (
          <CardMessage>{t('web.no_reports')}</CardMessage>
        ) : (
          <>
            <List>{(all ? list : list.slice(0, FIRST_REPORTS)).map(row)}</List>
            {!all && list.length > FIRST_REPORTS && (
              <Button onClick={() => setAll(true)}>{t('web:account.reports_all', { total: list.length })}</Button>
            )}
          </>
        )}
        {/* The ticket form of /support, opened with the category and, during a
            ride, that ride (TG-18, point 8). /support checks again that the ride
            is the rider's before attaching it. */}
        <List>
          <Row
            icon="ticket"
            title={t('web.report_problem')}
            detail={t(ride ? 'web.report_problem_desc_ride' : 'web.report_problem_desc')}
            href={supportReportHref(ride?.id)}
          />
        </List>
      </div>
    </Group>
  );
}
