import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, press, renderScreen } from './dom';
import { emptyRestResponse, installFakeSupabase } from './fakeSupabase';
import { tr } from './i18n';

/**
 * The cards of the safety screen of both apps with large text (TG-480). A title beside an icon has
 * to take the room that is left and go down a line, or it takes the whole card and pushes what
 * comes after it out. jsdom does not lay out, so this checks the styles that decide it.
 */
export function safetyLargeTextCases(Screen: ComponentType, firstTip: string) {
  describe('the safety cards with large text', () => {
    beforeEach(() => {
      installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
    });

    /** A title that takes only the room its row leaves it, right inside the row. */
    function expectToTakeWhatIsLeft(title: HTMLElement) {
      const { flexGrow, flexShrink, flexBasis } = getComputedStyle(title);
      expect([flexGrow, flexShrink, flexBasis]).toEqual(['1', '1', '0%']);
      expect(title.parentElement!.children.length).toBeGreaterThan(1);
    }

    it('the title of the tips leaves the arrow its place', async () => {
      await renderScreen(Screen);
      const title = getByText(tr('safety.tips_title'));
      expectToTakeWhatIsLeft(title);
      const row = title.parentElement!;
      const arrow = () => row.lastElementChild!.getAttribute('data-icon');
      expect(arrow()).toBe('Ionicons:chevron-down');
      // And the row still opens the tips.
      await press(row);
      expect(getByText(tr(`safety.${firstTip}`))).toBeTruthy();
      expect(arrow()).toBe('Ionicons:chevron-up');
    });

    it('the title of the reports stays inside its card', async () => {
      await renderScreen(Screen);
      expectToTakeWhatIsLeft(getByText(tr('safety.my_reports')));
    });
  });
}
