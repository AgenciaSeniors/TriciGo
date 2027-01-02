// ============================================================
// Panel: the questions of the driver's Help (app/content/driver-faqs/page.tsx, 00800, TG-32).
// The assistant answers with these texts and the whole team writes them, so two people editing the
// same one must not erase each other's: a save goes over the revision that was opened, and a
// conflict shows both. Every text it had stays, with who wrote it, and can be brought back.
// ============================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canOpenPanelPath, PANEL_ROLES, type PanelRole } from '@tricigo/utils/adminPanelAccess';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import DriverFaqsPage from '@/app/content/driver-faqs/page';
import { formatAdminDate } from '@/lib/formatDate';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const panel = vi.hoisted(() => ({ role: 'marketing' as string | null }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

const tr = (key: string, options: Record<string, unknown> = {}) => text(`driver_faqs.${key}`, { ns: 'admin', ...options });
const faq = (changes: object = {}) => ({
  audience: 'driver', topic: 'saldo', sort_order: 10, is_active: true, question_es: '¿Para qué es mi saldo?', answer_es: 'Paga la comisión.',
  question_en: 'What is my balance for?', answer_en: 'It pays the commission.', question_pt: 'Para que serve meu saldo?', answer_pt: 'Paga a comissão.',
  alternates: ['Qué hago con el saldo'], before_approval: false, revision: 3, updated_at: '2026-12-23T15:00:00Z', editor: 'Ana', ...changes,
});
const draftOf = ({ audience: _a, topic: _t, revision: _r, updated_at: _u, editor: _e, ...draft }: ReturnType<typeof faq>) => draft;

/** A text it had, as admin_support_faq_history gives it. */
const version = (revision: number, editor: string | null, changes: object = {}) => {
  const { audience: _a, topic: _t, sort_order: _s, updated_at: _u, ...text } = faq({ revision, editor, ...changes });
  return { ...text, saved_at: `2026-12-${20 + revision}T15:00:00Z` };
};

let backend: FakeSupabase;
let rows: ReturnType<typeof faq>[];
let answer: object;
let versions: () => Response;
const openHistory = async () => {
  await press(getButton(tr('history_open')));
  return waitFor(() => {
    const list = document.querySelector<HTMLElement>(`[aria-label="${tr('history_title')}"]`);
    if (!list) throw new Error('no history yet');
    return list;
  });
};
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
  versions = () => json([]);
  panel.role = 'marketing';
  backend = installFakeSupabase();
  // 00886: without an app, the ones of the drivers.
  const listed = (audience: unknown) => json(rows.filter((row) => row.audience === audience));
  backend.onPath('/rest/v1/rpc/admin_support_faqs', () => listed('driver'));
  backend.onPath('/rest/v1/rpc/admin_support_faqs_of', (request) => listed((request.body as { p_audience: string }).p_audience));
  backend.onPath('/rest/v1/rpc/admin_save_support_faq', () => json(answer));
  backend.onPath('/rest/v1/rpc/admin_support_faq_history', () => versions());
});

describe('the questions of Help', () => {
  it.each([...PANEL_ROLES])('the whole team opens it and writes (%s)', async (role: PanelRole) => {
    expect(canOpenPanelPath(role, '/content/driver-faqs')).toBe(true);
    panel.role = role;
    await open();
    await typeInto(area('Paga la comisión.'), 'Otra');
    expect(isDisabled(getButton(tr('save')))).toBe(false);
  });
  it('without a role that may write there is nothing to press', async () => {
    panel.role = null;
    await open();
    expect([...queryAllButtons(tr('new')), ...queryAllButtons(tr('save'))]).toEqual([]);
    expect(area('Paga la comisión.').readOnly).toBe(true);
  });
  it('the list says which are published and which miss a language', async () => {
    await open();
    expect(document.querySelector('h1')!.textContent).toBe('Preguntas de Ayuda');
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
  it('who writes it says whether it is also for who is not approved yet', async () => {
    await open();
    const box = () => {
      const label = [...document.querySelectorAll('label')].find((one) => one.textContent?.includes(tr('before_approval')))!;
      expect(label.textContent).toContain(tr('before_approval_help'));
      return label.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    };
    expect(box().checked).toBe(false);
    await press(box());
    rows = [faq({ before_approval: true, revision: 4 })];
    await press(getButton(tr('save')));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({ p_faq: { ...draftOf(faq()), before_approval: true } });
    await waitFor(() => expect(box().checked).toBe(true));
    // A new question is not, until somebody marks it.
    await press(getButton(tr('new')));
    expect(box().checked).toBe(false);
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
  it('and what they changed and I did not stays as they left it', async () => {
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía');
    answer = { error: 'faq_changed', revision: 4 };
    // Luis withdrew it, moved it, and corrected the English.
    const his = { is_active: false, sort_order: 50, alternates: ['Mi saldo'], answer_en: 'It is for the commission.' };
    rows = [faq({ ...his, revision: 4, editor: 'Luis' })];
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(tr('conflict', { editor: 'Luis' })));
    expect(area('It is for the commission.')).toBeTruthy();
    // Only what both of us wrote is a difference.
    expect(screenText().split(tr('theirs'))).toHaveLength(2);
    answer = { success: true, revision: 5 };
    await press(getButton(tr('save_mine')));
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toMatchObject({ p_expected_revision: 4, p_faq: { ...draftOf(faq()), ...his, answer_es: 'La mía' } });
  });
  it('the order and the other ways to ask show what was saved too', async () => {
    await open();
    await typeInto(area('Qué hago con el saldo'), 'Para qué sirve');
    await typeInto(document.querySelector<HTMLInputElement>('input[type="number"]')!, '30');
    answer = { error: 'faq_changed', revision: 4 };
    rows = [faq({ sort_order: 50, alternates: ['Mi saldo', 'El saldo'], revision: 4, editor: 'Luis' })];
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(`${tr('theirs')} 50`));
    expect(screenText()).toContain(`${tr('theirs')} Mi saldo · El saldo`);
    expect(area('Para qué sirve')).toBeTruthy();
  });
  it('while it is being saved nothing changes under it', async () => {
    let settle!: (response: Response) => void;
    backend.onPath('/rest/v1/rpc/admin_save_support_faq', () => new Promise<Response>((resolve) => { settle = resolve; }));
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía');
    await press(getButton(tr('save')));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('form textarea, form input')];
    expect(fields.filter((field) => !field.readOnly && !field.disabled)).toEqual([]);
    expect([tr('new'), /^¿Cómo me llegan los viajes\?/].map((name) => isDisabled(getButton(name)))).toEqual([true, true]);
    rows = [faq({ answer_es: 'La mía', revision: 4 }), rows[1]!];
    settle(json(answer));
    await waitFor(() => expect(screenText()).toContain(tr('saved_published')));
    expect(area('La mía').readOnly).toBe(false);
    expect(isDisabled(getButton(tr('new')))).toBe(false);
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
  it('a save whose answer was lost is found done, not taken for somebody else', async () => {
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía ');
    backend.onPath('/rest/v1/rpc/admin_save_support_faq', () => { throw new TypeError('Failed to fetch'); });
    await press(getButton(tr('save')));
    await waitFor(() => expect(isDisabled(getButton(tr('save')))).toBe(false));
    rows = [faq({ answer_es: 'La mía', revision: 4, editor: 'Yo' })];
    backend.onPath('/rest/v1/rpc/admin_save_support_faq', () => json({ error: 'faq_changed', revision: 4 }));
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(tr('saved_published')));
    expect(screenText()).not.toContain(tr('conflict', { editor: 'Yo' }));
    // Nothing is left to save, and what comes next goes over what is there.
    expect(isDisabled(getButton(tr('save')))).toBe(true);
    // Also a new one: nobody took its key.
    await press(getButton(tr('new')));
    await typeInto(document.querySelector<HTMLInputElement>('input[placeholder="recargas"]')!, 'recargas');
    rows = [...rows, faq({ topic: 'recargas', question_es: '', answer_es: '', question_en: '', answer_en: '', question_pt: '', answer_pt: '', alternates: [], is_active: false, sort_order: 20, revision: 1 })];
    await press(getButton(tr('save')));
    await waitFor(() => expect(screenText()).toContain(tr('saved_withdrawn')));
    expect(screenText()).not.toContain(tr('topic_taken'));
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
  it('shows each text it had once, with who wrote it, and not the one it has', async () => {
    versions = () => json([
      version(5, 'Luis'), version(4, 'Luis', { answer_es: 'La de Marta', is_active: false }), version(3, 'Marta', { answer_es: 'La de Marta' }),
      version(2, null, { answer_en: 'Other', answer_pt: 'Outra' }), version(1, null, { answer_es: 'La primera' }),
    ]);
    await open();
    const items = [...(await openHistory()).querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toHaveLength(3);
    // Withdrawing it repeated the text: it is Marta's, not of who withdrew it.
    expect(items[0]).toContain(`Marta, ${formatAdminDate('2026-12-23T15:00:00Z')}`);
    expect(items[0]).toContain('La de Marta');
    expect(items[0]).toContain(tr('history_differs', { languages: tr('language_es').toLowerCase() }));
    expect(items[1]).toContain(tr('somebody'));
    expect(items[1]).toContain(tr('history_differs', { languages: `${tr('language_en').toLowerCase()}, ${tr('language_pt').toLowerCase()}` }));
    expect(items[2]).toContain(tr('original_text'));
    expect(items[2]).toContain('La primera');
  });
  it('bringing one back fills the three languages, and is saved like any other change', async () => {
    versions = () => json([version(3, 'Ana'), version(1, null, { question_es: '¿Y el saldo?', answer_es: 'La primera', answer_en: 'The first', answer_pt: 'A primeira', alternates: ['Para qué sirve'], is_active: false })]);
    await open();
    await openHistory();
    await press(getButton(new RegExp(`^${tr('history_restore')}`)));
    expect(screenText()).toContain(tr('history_restored', { editor: tr('original_text'), date: formatAdminDate('2026-12-21T15:00:00Z') }));
    for (const value of ['¿Y el saldo?', 'La primera', 'The first', 'A primeira', 'Para qué sirve']) expect(area(value)).toBeTruthy();
    expect(saves()).toEqual([]);
    await press(getButton(tr('save')));
    await waitFor(() => expect(saves()).toHaveLength(1));
    // It stays published and in its place: what comes back is the text.
    expect(saves()[0]).toEqual({ p_audience: 'driver', p_topic: 'saldo', p_expected_revision: 3, p_faq: {
      ...draftOf(faq()), question_es: '¿Y el saldo?', answer_es: 'La primera', answer_en: 'The first', answer_pt: 'A primeira', alternates: ['Para qué sirve'],
    } });
  });
  it('bringing one back over something written asks first', async () => {
    versions = () => json([version(1, null, { answer_es: 'La primera' })]);
    await open();
    await typeInto(area('Paga la comisión.'), 'La mía');
    await openHistory();
    await press(getButton(new RegExp(`^${tr('history_restore')}`)));
    expect(area('La mía')).toBeTruthy();
    getByText(tr('history_replace_body'));
    await press(getButton(tr('history_replace_confirm')));
    expect(area('La primera')).toBeTruthy();
  });
  it('says when there is none, and when they could not be read', async () => {
    await open();
    await press(getButton(tr('history_open')));
    await waitFor(() => expect(screenText()).toContain(tr('history_empty')));
    await press(getButton(tr('history_close')));
    expect(screenText()).not.toContain(tr('history_empty'));
    versions = () => json({ message: 'boom' }, { status: 500 });
    await press(getButton(tr('history_open')));
    await waitFor(() => expect(screenText()).toContain(tr('history_error')));
    versions = () => json([version(1, null, { answer_es: 'La primera' })]);
    await press(getButton(text('common.retry', { ns: 'admin' })));
    await waitFor(() => expect(screenText()).toContain('La primera'));
  });
  it('the earlier texts of one question do not show in another', async () => {
    versions = () => json([version(1, null, { answer_es: 'La primera' })]);
    await open();
    await openHistory();
    await press(getButton(/^¿Cómo me llegan los viajes\?/));
    expect(screenText()).not.toContain('La primera');
  });
  it('before the migration it says so', async () => {
    backend.onPath('/rest/v1/rpc/admin_support_faqs', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    await renderScreen(() => <AdminToastProvider><DriverFaqsPage /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain(tr('unavailable')));
  });
});

describe('the questions of the passenger app', () => {
  const rider = (changes: object = {}) => faq({ audience: 'rider', topic: 'cancel', question_es: '¿Me cobran por cancelar?', answer_es: 'No.', ...changes });
  it('are in their own tab, and are saved as theirs', async () => {
    rows = [...rows, rider()];
    await open();
    expect(queryAllButtons(/^¿Me cobran por cancelar\?/)).toEqual([]);
    await press(getButton('Pasajeros'));
    await press(await waitFor(() => getButton(/^¿Me cobran por cancelar\?/)));
    expect(queryAllButtons(/^¿Para qué es mi saldo\?/)).toEqual([]);
    // Nobody waits to be approved to be a passenger.
    expect(screenText()).not.toContain(tr('before_approval'));
    await typeInto(area('No.'), 'No, nunca.');
    rows = [rider({ answer_es: 'No, nunca.', revision: 4 })];
    await press(getButton(tr('save')));
    await waitFor(() => expect(saves()).toEqual([expect.objectContaining({ p_audience: 'rider', p_topic: 'cancel' })]));
    await openHistory().catch(() => null);
    expect(backend.requests.filter((request) => request.path.includes('faq_history')).at(-1)?.body).toEqual({ p_audience: 'rider', p_topic: 'cancel' });
  });
  it('changing the tab does not lose what is being written', async () => {
    rows = [...rows, rider()];
    await open();
    await typeInto(area('Paga la comisión.'), 'A medias');
    await press(getButton('Pasajeros'));
    expect(screenText()).toContain(tr('leave_body'));
    await press(getButton(tr('leave_stay')));
    expect(area('A medias')).toBeTruthy();
    await press(getButton('Pasajeros'));
    await press(getButton(tr('leave_confirm')));
    await waitFor(() => getButton(/^¿Me cobran por cancelar\?/));
  });
});
