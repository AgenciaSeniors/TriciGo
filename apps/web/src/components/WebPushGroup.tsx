'use client';

import { useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { FormMessage } from '@/components/FormField';
import { Group, List, Row } from '@/components/ui/Group';
import { SwitchRow } from '@/components/ui/Switch';
import { WebErrorState } from '@/components/WebErrorState';
import { useRead } from '@/lib/useRead';
import { readWebPush, turnOffWebPush, turnOnWebPush, type WebPushState } from '@/lib/webPush';

/** What a browser that cannot be asked needs to hear: [title, what to do]. */
const INSTEAD: Partial<Record<WebPushState, [titleKey: string, detailKey: string]>> = {
  home_screen: ['push.home_screen_title', 'push.home_screen'],
  unsupported: ['push.unsupported_title', 'push.unsupported'],
  blocked: ['push.blocked_title', 'push.blocked'],
};

/**
 * The notices of TriciGo in this browser (TG-18): one switch, which is the only place of the site that
 * asks for the permission. It says what is true now: it looks again when the person comes back, for
 * example from the settings of the browser. While the server cannot send them, there is nothing here.
 */
export function WebPushGroup({ userId }: { userId: string | null }) {
  const { t } = useTranslation('web');
  const push = useRead(userId, () => readWebPush(), { refresh: true });
  /** Where the switch is going, until it gets there. */
  const [going, setGoing] = useState<boolean | null>(null);
  const [problemKey, setProblemKey] = useState<string | null>(null);

  async function turn(on: boolean) {
    setGoing(on);
    setProblemKey(null);
    try {
      let state: WebPushState = 'off';
      if (on) {
        const answer = await turnOnWebPush(push.data!.serverKey);
        if (answer === 'dismissed') setProblemKey('push.dismissed');
        else state = answer;
      } else {
        await turnOffWebPush();
      }
      push.change((now) => ({ ...now, state }));
    } catch (err) {
      // Its message can have the address of this browser: only its name goes to the console.
      console.error('The notices of this browser did not change:', (err as Error | null)?.name);
      setProblemKey(on ? 'push.on_error' : 'push.off_error');
    } finally {
      setGoing(null);
    }
  }

  if (push.failed) {
    return (
      <Group title={t('push.title')}>
        <WebErrorState compact title={t('push.load_error')} onRetry={push.reload} retrying={push.busy} />
      </Group>
    );
  }
  if (!push.data || push.data.state === 'unavailable') return null;
  const instead = INSTEAD[push.data.state];
  return (
    <Group title={t('push.title')} note={instead ? undefined : t('push.note')}>
      <List>
        {instead ? (
          <Row icon="bell" title={t(instead[0])} detail={t(instead[1])} />
        ) : (
          <SwitchRow
            title={t('push.switch')}
            detail={t('push.detail')}
            on={going ?? push.data.state === 'on'}
            busy={going !== null}
            onChange={(on) => { void turn(on); }}
          />
        )}
      </List>
      {problemKey && <FormMessage tone="error">{t(problemKey)}</FormMessage>}
    </Group>
  );
}
