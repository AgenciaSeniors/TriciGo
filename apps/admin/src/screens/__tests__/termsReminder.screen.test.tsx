import { describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import ContentPage from '@/app/content/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const rows = ['privacy', 'terms'].map(slug => ({
  id: slug, slug, title_es: slug, title_en: slug, body_es: '', body_en: '',
  updated_at: '2026-12-20T12:00:00Z', updated_by: null,
}));

describe('Romanian contract reminder in the legal editor', () => {
  it.each([
    ['es', 'contrato en rumano'],
    ['en', 'Romanian contract'],
    ['pt', 'contrato em romeno'],
  ] as const)('describes Save for terms alone in %s', async (language, phrase) => {
    await i18n.changeLanguage(language);
    const label = (key: string) => String(i18n.t(`admin:content.${key}`));
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/cms_content', req => restRowsResponse(req, rows));
    await renderScreen(() => <AdminToastProvider><ContentPage /></AdminToastProvider>);

    async function edit(slug: string) {
      const heading = await waitFor(() => getByText(label(`slug_${slug}_title`)));
      await press(heading.closest('article')!.querySelector('button')!);
      return getButton(label('save_changes'));
    }

    const save = await edit('terms');
    const description = save.getAttribute('aria-describedby');
    expect(description).toBeTruthy();
    const reminder = document.getElementById(description!)!;
    expect(reminder.textContent).toContain(phrase);
    expect(reminder.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await press(getButton(label('cancel')));
    expect(screenText()).not.toContain(phrase);
    const privacySave = await edit('privacy');
    expect(privacySave.getAttribute('aria-describedby')).toBeNull();
    expect(screenText()).not.toContain(phrase);
    expect(backend.requests.map(request => request.method)).toEqual(['GET']);
  });
});
