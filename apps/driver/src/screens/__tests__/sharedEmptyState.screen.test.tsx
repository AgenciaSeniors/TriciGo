import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const error = tr('load_error');
const retry = tr('retry');
const empty = tr('profile.no_posts');

describe.each([false, true])('shared EmptyState with compact=%s', compact => {
  it('renders just the title when there is no description or action', async () => {
    await renderScreen(() => <EmptyState compact={compact} title={empty} icon="newspaper-outline" />);
    expect(getByText(empty)).toBeTruthy();
    expect(queryAllButtons(/./)).toHaveLength(0);
  });

  it('exposes a single named retry and swaps the failed view on recovery', async () => {
    const attempt = vi.fn();
    function RetryExample() {
      const [tries, setTries] = useState(0);
      if (tries === 2) return <EmptyState compact={compact} title={empty} icon="newspaper-outline" />;
      return (
        <EmptyState
          compact={compact}
          title={error}
          description={tries === 0 ? 'First attempt' : 'Second attempt'}
          icon="cloud-offline-outline"
          action={{
            label: retry,
            onPress: () => {
              attempt();
              setTries(n => n + 1);
            },
          }}
        />
      );
    }

    await renderScreen(RetryExample);
    expect(getByText('First attempt')).toBeTruthy();
    expect(getByText(error)).toBeTruthy();
    expect(queryAllButtons(retry)).toHaveLength(1);
    expect(attempt).not.toHaveBeenCalled();
    await press(getButton(retry));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(getByText('Second attempt')).toBeTruthy();
    expect(queryAllByText('First attempt')).toHaveLength(0);
    await press(getButton(retry));
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(getByText(empty)).toBeTruthy();
    expect(queryAllByText(error)).toHaveLength(0);
    expect(queryAllByText('Second attempt')).toHaveLength(0);
    expect(queryAllButtons(retry)).toHaveLength(0);
  });
});
