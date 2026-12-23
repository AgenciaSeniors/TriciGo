// ============================================================
// Panel: the questions of the driver's Help (app/content/driver-faqs/page.tsx, 00800, TG-32).
// The assistant answers with these texts, so two people editing the same one must not erase each
// other's: a save goes over the revision that was opened, and a conflict shows both.
// ============================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canOpenPanelPath, PANEL_ROLES } from '@tricigo/utils/adminPanelAccess';
import { getButton, getByText, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import DriverFaqsPage from '@/app/content/driver-faqs/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const tr = (key: string, options: Record<string, unknown> = {}) => text(`driver_faqs.${key}`, { ns: 'admin', ...options });
const faq = (changes: object = {}) => ({
  audience: 'driver', topic: 'saldo', sort_order: 10, is_active: true, question_es: '¿Para qué es mi saldo?', answer_es: 'Paga la comisión.',
  question_en: 'What is my balance for?', answer_en: 'It pays the commission.', question_pt: 'Para que serve meu saldo?', answer_pt: 'Paga a comissão.',
  alternates: ['Qué hago con el saldo'], revision: 3, updated_at: '2026-12-23T15:00:00Z', editor: 'Ana', ...changes,
});
const draftOf = ({ audience: _a, topic: _t, revision: _r, updated_at: _u, editor: _e, ...draft }: ReturnType<typeof faq>) => draft;

let backend: FakeSupabase;
let rows: ReturnType<typeof faq>[];
let answer: object;
const saves = () => backend.requests.filter((request) => request.path.startsWith('/rest/v1/rpc/admin_save_support_faq')).map((request) => request.body);
const area = (value: string) => {
  const found = [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].find((el) => el.value === value);
  if (!found) throw new Error(`no field with "${value}"`);
  return found;
};
async function open(question = '¿Para qué es mi saldo?') {
  await renderScreen(() => <AdminToastProvider><DriverFaqsPage /></AdminToastProvider>);
  await press(await waitFor(() => getButton(new RegExp(`^${question.replace(/[?¿]/g, '\\$&')}`))));
}

beforeEach(() => {
  rows = [faq(), faq({ topic: 'viajes', question_es: '¿Cómo me llegan los viajes?', is_active: false, answer_pt: '', sort_order: 20, editor: null })];
  answer = { success: true, revision: 4 };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/admin_support_faqs', () => json(rows));
  backend.onPath('/rest/v1/rpc/admin_save_support_faq', () => json(answer));
});

describe('the questions of Help', () => {
  it('only admins open it', () => {
    expect(PANEL_ROLES.filter((role) => canOpenPanelPath(role, '/content/driver-faqs'))).toEqual(['admin', 'super_admin']);
  });
  it('the list says which are published and which miss a language', async () => {
    await open();
    expect(getButton(/^¿Para qué es mi saldo\?/).textContent).toContain(tr('published'));
    const other = getButton(/^¿Cómo me llegan los viajes\?/).textContent;
    expect(other).toContain(tr('withdrawn'));
    expect(other).toContain('Falta 1 texto');
    expect(screenText()).toContain('Último cambio: Ana');
  });
  it('saves the whole question over the revision that was opened', async () => {
    await open();
    expect(isDisabled(getButton(tr('save')))).toBe(true);
    await typeInto(area('Paga la comisión.'), 'Paga la comisión de cada viaje.');
    rows = [faq({ answer_es: 'Paga la comisión de cada viaje.', revision: 4 })];
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(tr('saved_published')));
    expect(saves()).toEqual([{ p_audience: 'driver', p_topic: 'saldo', p_expected_revision: 3, p_faq: { ...draftOf(faq()), answer_es: 'Paga la comisión de cada viaje.' } }]);
    expect(isDisabled(getButton(tr('save')))).toBe(true);
  });
  it('if somebody saved in between, nothing is written and both texts show', async () => {
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía');
    answer = { error: 'faq_changed', revision: 4 };
    rows = [faq({ answer_es: 'La de Luis', revision: 4, editor: 'Luis' })];
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function scroll(this: Element) { seen.push(this); });
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(tr('conflict', { editor: 'Luis' })));
    // Save is at the foot of the form: the notice comes to the person.
    expect(seen.map((el) => el.getAttribute('role'))).toEqual(['alert']);
    expect(screenText()).toContain('La de Luis');
    expect(area('La mía')).toBeTruthy();
    expect(isDisabled(getButton(tr('save')))).toBe(true);
    // Mine, knowing what it replaces.
    answer = { success: true, revision: 5 };
    await press(getButton(tr('save_mine')));
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toMatchObject({ p_expected_revision: 4, p_faq: { answer_es: 'La mía' } });
  });
  it('or theirs, and mine is dropped', async () => {
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía');
    answer = { error: 'faq_changed', revision: 4 };
    rows = [faq({ answer_es: 'La de Luis', revision: 4, editor: 'Luis' })];
    await press(getButton(tr('save')));
    await press(await waitFor(() => getButton(tr('keep_theirs'))));
    expect(area('La de Luis')).toBeTruthy();
    expect(saves()).toHaveLength(1);
  });
  it('is not published with a language missing', async () => {
    await open('¿Cómo me llegan los viajes?');
    await press(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    expect(isDisabled(getButton(tr('save')))).toBe(true);
    getByText(tr('error_faq_incomplete'));
  });
  it('a new one needs a key that nobody uses', async () => {
    await open();
    await press(getButton(tr('new')));
    const key = document.querySelector<HTMLInputElement>('input[placeholder="recargas"]')!;
    await typeInto(key, 'Con Espacios');
    expect(isDisabled(getButton(tr('save')))).toBe(true);
    await typeInto(key, 'recargas');
    answer = { error: 'faq_changed' };
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(tr('topic_taken')));
    expect(saves()[0]).toMatchObject({ p_topic: 'recargas', p_expected_revision: 0, p_faq: { is_active: false, sort_order: 30 } });
  });
  it('leaving with something written asks first', async () => {
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía');
    await press(getButton(/^¿Cómo me llegan los viajes\?/));
    await press(getButton(tr('leave_stay')));
    expect(area('La mía')).toBeTruthy();
    await press(getButton(/^¿Cómo me llegan los viajes\?/));
    await press(getButton(tr('leave_confirm')));
    expect(() => area('La mía')).toThrow();
    expect(saves()).toEqual([]);
  });
  it('before the migration it says so', async () => {
    backend.onPath('/rest/v1/rpc/admin_support_faqs', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    await renderScreen(() => <AdminToastProvider><DriverFaqsPage /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain(tr('unavailable')));
  });
});
