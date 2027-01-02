import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const actor = vi.hoisted(() => ({ role: 'admin', id: 'qa', status: 'pending', fleet: false, linked: false }));
const details = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ contact_phone: '+5351234567', contact_email: 'qa@example.invalid' }));
const decide = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), reactivate: vi.fn(), suspend: vi.fn() }));
const readAccount = vi.hoisted(() => vi.fn());
const Refusal = vi.hoisted(() => class AppError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
});
const company = () => ({
  id: actor.id, name: 'QA Company', status: actor.status, is_fleet_owner: actor.fleet, ...account, created_at: '2026-01-01T12:00:00Z',
  allowed_service_types: [], allowed_hours_start: '08:00', allowed_hours_end: '18:00',
});
// What 00796 answers. 00812 adds that deciding erases it.
const before00812 = { contact_name: 'QA Contact', sector: 'tourism', employees_count_range: '1-10',
  estimated_rides_per_month: 0, preferred_payment: 'cash', requires_invoice: false, comments: 'QA Note' };
const result = { ...before00812, erased_on_decision: true };
vi.mock('@/components/FleetReview', () => ({ FleetReview: () => null }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: actor.id }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: actor.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'qa-reviewer' }) }));
vi.mock('@tricigo/api', () => ({
  // Not a business of the pilot.
  businessService: { isPilot: async () => false, getPickups: async () => [], getBookers: async () => [] },
  AppError: Refusal,
  corporateService: {
    getRequestDetails: details, approveAccount: decide.approve, rejectAccount: decide.reject, reactivateAccount: decide.reactivate,
    suspendAccount: decide.suspend, getOpenRides: async () => ({ to_cancel: 0, to_pay: 0 }),
    getAccount: readAccount,
    getEmployeesPage: async () => ({ rows: [], total: null, hasMore: false }), getAccountEmployeeCount: async () => 0,
    getCorporateRides: async () => [],
  },
  fleetService: { getAccountIdsWithFleet: async () => new Set(actor.linked ? [actor.id] : []) },
  walletService: { getCorporateBalance: async () => ({ available: 0, held: 0 }) },
}));

beforeEach(() => {
  Object.assign(actor, { role: 'admin', id: 'qa', status: 'pending', fleet: false, linked: false });
  Object.assign(account, { contact_phone: '+5351234567', contact_email: 'qa@example.invalid' });
  details.mockReset().mockResolvedValue(result);
  readAccount.mockReset().mockImplementation(async () => company());
  decide.approve.mockReset().mockResolvedValue(undefined);
  decide.reject.mockReset().mockResolvedValue(undefined);
  decide.reactivate.mockReset().mockResolvedValue(undefined);
  decide.suspend.mockReset().mockResolvedValue(undefined);
});

it.each(['admin', 'super_admin', 'operator', 'marketing'])('TG251 review display for %s', async (role) => {
  actor.role = role;
  const reviewer = role === 'admin' || role === 'super_admin';
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('QA Company'));
  expect(screenText()).toContain('08:00 - 18:00');
  expect(details).toHaveBeenCalledTimes(reviewer ? 1 : 0);
  if (reviewer) {
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    expect(details).toHaveBeenCalledWith('qa');
    expect(screenText()).toContain('Turismo');
    expect(screenText()).toContain('1-10');
    expect(screenText()).toContain('Efectivo');
    expect(screenText()).toContain('No');
    expect(document.querySelector('[data-testid="request-rides"]')?.textContent).toBe('0');
  }
  expect.soft(screenText().includes('QA Note')).toBe(reviewer);
});

it('TG251 isolates a failed read and retries without disabling the page', async () => {
  details.mockRejectedValueOnce(new Error('internal'));
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  const retry = await waitFor(() => getButton('Reintentar'));
  expect(screenText()).toContain('QA Company');
  expect(screenText()).not.toContain('internal');
  await press(retry);
  await waitFor(() => expect(screenText()).toContain('QA Note'));
  expect(details).toHaveBeenCalledTimes(2);
});

it('TG251 distinguishes an older application with no details', async () => {
  details.mockResolvedValueOnce(null);
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Esta solicitud no tiene datos adicionales.'));
  expect(screenText()).not.toContain('Reintentar');
});

it.each([
  ['pending', true, false],
  ['pending', false, true],
  ['approved', true, false],
  ['rejected', false, true],
] as const)('skips private data for %s, fleet %s, linked %s', async (status, fleet, linked) => {
  Object.assign(actor, { status, fleet, linked });
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('QA Company'));
  expect(details).not.toHaveBeenCalled();
  expect(screenText()).not.toContain('QA Note');
});

it('TG251 ignores a late response after navigation and clears private text on loss of access', async () => {
  // Not Promise.withResolvers: CI runs Node 20.
  let answerFirst!: (value: typeof result) => void;
  const first = new Promise<typeof result>(resolve => { answerFirst = resolve; });
  details.mockReturnValueOnce(first).mockResolvedValueOnce({
    ...result, contact_name: 'Second contact', requires_invoice: null, comments: '<b>text</b>',
  });
  let refresh!: () => void;
  function Host() {
    const [, setCount] = useState(0);
    refresh = () => setCount(count => count + 1);
    return <AdminToastProvider><Business /></AdminToastProvider>;
  }
  await renderScreen(Host);
  await waitFor(() => expect(details).toHaveBeenCalledWith('qa'));
  await act(async () => { actor.id = 'second'; refresh(); });
  await waitFor(() => expect(screenText()).toContain('Second contact'));
  await act(async () => { answerFirst(result); });
  expect(screenText()).not.toContain('QA Contact');
  expect(screenText()).toContain('<b>text</b>');
  expect(document.querySelector('[data-testid="request-invoice"]')?.textContent).toBe('Sin especificar');
  await act(async () => { actor.role = 'operator'; refresh(); });
  expect(screenText()).not.toContain('Second contact');
  expect(details).toHaveBeenCalledTimes(2);
});

const page = () => renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
const decision = (over: object = {}) => ({
  resolution: 'approved', resolved_at: '2026-12-23T15:00:00Z', resolved_by_name: 'Carla Ops', contact_erased: false, ...over,
});

it('00812 says who approved a request and that its form went, and keeps the contact', async () => {
  actor.status = 'approved';
  details.mockResolvedValue(decision());
  await page();
  await waitFor(() => expect(screenText()).toMatch(/Aprobada el 23 dic\.? 2026.* por Carla Ops\./));
  expect(screenText()).toContain('Los datos del formulario se borraron al resolverla. El teléfono y el correo quedaron como contacto de la empresa.');
  expect(screenText()).toContain('+5351234567');
  expect(screenText()).not.toContain('Se borró al resolver la solicitud.');
  expect(screenText()).not.toContain('Nombre del responsable');
});

it('00812 says that the contact of a rejected company was erased instead of leaving it blank', async () => {
  actor.status = 'rejected';
  Object.assign(account, { contact_phone: '', contact_email: null });
  details.mockResolvedValue(decision({ resolution: 'rejected', resolved_by_name: null, contact_erased: true }));
  await page();
  await waitFor(() => expect(screenText()).toMatch(/Rechazada el 23 dic\.? 2026[^.]*\./));
  expect(screenText()).toContain('Los datos del formulario, el teléfono y el correo se borraron al resolverla. El nombre y el NIT de la empresa quedan.');
  expect(screenText()).toContain('Se borró al resolver la solicitud.');
  expect(screenText()).not.toContain('por null');
});

it('00812 shows nothing of the request of a decided company when the server has nothing', async () => {
  actor.status = 'approved';
  details.mockResolvedValue(null);
  await page();
  await waitFor(() => expect(details).toHaveBeenCalledTimes(1));
  expect(screenText()).toContain('QA Company');
  expect(screenText()).not.toContain('Datos de la solicitud');
});

it('00812 warns before deciding, and shows the decision once it is made', async () => {
  await page();
  await waitFor(() => expect(screenText()).toContain('Estos datos se borran al aprobar o rechazar la solicitud.'));
  await press(getButton('Rechazar'));
  expect(document.querySelector('[role="dialog"]')!.textContent)
    .toContain('Al rechazar se borran los datos del formulario, el teléfono y el correo de la empresa. El nombre y el NIT quedan. No se puede deshacer.');
  await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, 'Faltan papeles');
  decide.reject.mockImplementation(async () => {
    actor.status = 'rejected';
    Object.assign(account, { contact_phone: '', contact_email: null });
    details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
  });
  await press(Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).at(-1)!);
  expect(decide.reject).toHaveBeenCalledWith('qa', 'qa-reviewer', 'Faltan papeles');
  await waitFor(() => expect(screenText()).toContain('por Carla Ops.'));
  expect(screenText()).not.toContain('QA Contact');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('00812 loads the page again when somebody else decided first', async () => {
  await page();
  await waitFor(() => expect(screenText()).toContain('QA Contact'));
  decide.approve.mockImplementation(async () => {
    actor.status = 'rejected';
    details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
    throw new Refusal('changed', 'account_changed');
  });
  await press(getButton('Aprobar'));
  await waitFor(() => expect(screenText()).toContain('La cuenta cambió mientras la revisabas.'));
  await waitFor(() => expect(screenText()).toContain('Rechazada el'));
  expect(screenText()).not.toContain('QA Contact');
});

const CONTACT = ['+5351234567', 'qa@example.invalid', 'QA Contact', 'QA Note'];
const expectNoContactNorDecision = () => {
  for (const text of CONTACT) expect(screenText()).not.toContain(text);
  for (const name of ['Aprobar', 'Rechazar']) expect(queryAllButtons(name)).toHaveLength(0);
};
/** Somebody else rejects the request, and the server erases its contact. */
const rejectedElsewhere = () => {
  actor.status = 'rejected';
  Object.assign(account, { contact_phone: '', contact_email: null });
};

describe('00812 a request decided between the read of the account and the one of its details', () => {
  it('takes away the contact and the buttons, and reads the account again on its own', async () => {
    details.mockImplementation(async () => { rejectedElsewhere(); return decision({ resolution: 'rejected', contact_erased: true }); });
    await page();
    await waitFor(() => expect(screenText()).toContain('Se borró al resolver la solicitud.'));
    expectNoContactNorDecision();
    expect(screenText()).toContain('Rechazada el');
    expect(screenText()).toContain('Rechazada');
    expect(screenText()).not.toContain('Pendiente');
    expect(readAccount).toHaveBeenCalledTimes(2);
  });

  it('also when the account cannot be read again: it says so, and "Reintentar" does it', async () => {
    details.mockImplementation(async () => { rejectedElsewhere(); return decision({ resolution: 'rejected', contact_erased: true }); });
    readAccount.mockResolvedValueOnce(company()).mockRejectedValueOnce(new Error('internal'));
    await page();
    const retry = await waitFor(() => getButton('Reintentar'));
    expectNoContactNorDecision();
    expect(screenText()).toContain('Esta cuenta cambió y no pudimos volver a leerla.');
    expect(screenText()).toContain('Rechazada el');
    expect(screenText()).not.toContain('Pendiente');
    expect(screenText()).not.toContain('internal');
    // It waits for the person: one read on its own, not one after another.
    await flush();
    expect(readAccount).toHaveBeenCalledTimes(2);
    await press(retry);
    await waitFor(() => expect(screenText()).toContain('Se borró al resolver la solicitud.'));
    expect(screenText()).not.toContain('Esta cuenta cambió');
    expectNoContactNorDecision();
    expect(readAccount).toHaveBeenCalledTimes(3);
  });

  it('closes the window to reject that was open', async () => {
    let answer!: (value: object) => void;
    details.mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockResolvedValue(decision());
    await page();
    await press(await waitFor(() => getButton('Rechazar')));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    actor.status = 'approved';
    await act(async () => { answer(decision()); });
    await waitFor(() => expect(getButton('Suspender')).toBeDefined());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // An approved company keeps its contact: it is back once the account is read again.
    expect(screenText()).toContain('+5351234567');
  });

  it('does not read for ever when the server keeps saying two things', async () => {
    details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
    await page();
    await waitFor(() => expect(screenText()).toContain('Esta cuenta cambió'));
    await flush();
    expectNoContactNorDecision();
    expect(readAccount.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe('00812 an account that could not be read after its decision', () => {
  it.each([
    ['its own', async () => {}],
    ['the one of somebody else', async () => { throw new Refusal('changed', 'account_changed'); }],
  ])('does not bring back the contact nor the buttons: %s', async (_whose, reject) => {
    await page();
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    await press(getButton('Rechazar'));
    await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, 'Faltan papeles');
    decide.reject.mockImplementation(async () => { rejectedElsewhere(); await reject(); });
    readAccount.mockRejectedValue(new Error('internal'));
    details.mockRejectedValue(new Error('internal'));
    await press(Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).at(-1)!);
    await waitFor(() => expect(screenText()).toContain('Esta cuenta cambió y no pudimos volver a leerla.'));
    expectNoContactNorDecision();
  });
});

it.each([
  ['approved', 'Suspender', async () => {
    await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, 'Sin pago');
    await press(Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).at(-1)!);
  }],
  ['suspended', 'Reactivar', async () => {}],
])('does not offer again what it just did to a company that was %s when it cannot read it', async (status, action, confirm) => {
  actor.status = status;
  details.mockResolvedValue(decision());
  await page();
  await waitFor(() => expect(getButton(action)).toBeDefined());
  readAccount.mockRejectedValue(new Error('internal'));
  await press(getButton(action));
  await confirm();
  await waitFor(() => expect(screenText()).toContain('Esta cuenta cambió y no pudimos volver a leerla.'));
  expect(queryAllButtons(action)).toHaveLength(0);
});

describe('00812 the panel does not promise what the server does not do yet', () => {
  const openReject = async () => {
    await press(await waitFor(() => getButton('Rechazar')));
    return document.querySelector('[role="dialog"]')!.textContent!;
  };

  it.each([['with a form', before00812], ['without one', null]])('says nothing of erasing while 00812 is not applied: %s', async (_name, answer) => {
    details.mockResolvedValue(answer);
    await page();
    await waitFor(() => expect(screenText()).toContain(answer ? 'QA Note' : 'Esta solicitud no tiene datos adicionales.'));
    expect(await openReject()).not.toMatch(/borr/i);
    expect(screenText()).not.toMatch(/borr/i);
  });

  it('with 00812, an old request without a form says it too', async () => {
    details.mockResolvedValue({ erased_on_decision: true });
    await page();
    await waitFor(() => expect(screenText()).toContain('Esta solicitud no tiene datos adicionales.'));
    expect(screenText()).not.toContain('Sin especificar');
    expect(await openReject()).toContain('Al rechazar se borran los datos del formulario, el teléfono y el correo de la empresa. El nombre y el NIT quedan. No se puede deshacer.');
  });

  it('when it does not know, warns that it can happen', async () => {
    details.mockRejectedValue(new Error('internal'));
    await page();
    await waitFor(() => getButton('Reintentar'));
    expect(await openReject()).toContain('Al rechazar se pueden borrar los datos del formulario, el teléfono y el correo de la empresa, sin forma de recuperarlos.');
  });
});

it('00812 the refusal of the database has its text in the panel, and the page loads again', async () => {
  actor.status = 'suspended';
  details.mockResolvedValue(decision());
  await page();
  decide.reactivate.mockImplementation(async () => {
    rejectedElsewhere();
    details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
    throw new Refusal('raw text of the server', 'CORPORATE_REQUEST_DECIDED');
  });
  await press(await waitFor(() => getButton('Reactivar')));
  await waitFor(() => expect(screenText()).toContain('Esta solicitud ya se resolvió.'));
  expect(screenText()).not.toContain('raw text of the server');
  await waitFor(() => expect(screenText()).toContain('Rechazada el'));
  expect(queryAllButtons('Reactivar')).toHaveLength(0);
});

it.each([
  ['approved', false, false], ['suspended', false, false], ['pending', false, false], ['rejected', true, false], ['rejected', false, true],
])('00812 a blank contact alone is not an erased one: %s, fleet %s, linked %s', async (status, fleet, linked) => {
  Object.assign(actor, { status, fleet, linked });
  Object.assign(account, { contact_phone: '', contact_email: null });
  details.mockResolvedValue(status === 'pending' ? result : decision());
  await page();
  await waitFor(() => expect(screenText()).toContain('Sin teléfono ni correo.'));
  expect(screenText()).not.toContain('Se borró al resolver la solicitud.');
});

describe('00812 a decision whose answer did not arrive', () => {
  // What supabase-js gives: it does not reject, its error has an empty code.
  const lost = () => { throw { code: '', message: 'TypeError: Failed to fetch' }; };
  const dialog = () => document.querySelector('[role="dialog"]');
  const confirm = async (reason: string) => {
    await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, reason);
    await press(Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button')).at(-1)!);
  };

  it('reads the account again and shows what the server did', async () => {
    await page();
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    await press(getButton('Rechazar'));
    decide.reject.mockImplementation(async () => {
      rejectedElsewhere();
      details.mockResolvedValue(decision({ resolution: 'rejected', contact_erased: true }));
      lost();
    });
    await confirm('Faltan papeles');
    await waitFor(() => expect(screenText()).toContain('Rechazada el'));
    expectNoContactNorDecision();
    expect(dialog()).toBeNull();
  });

  it('keeps the contact away while it does not know', async () => {
    await page();
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    decide.approve.mockImplementation(async () => lost());
    readAccount.mockRejectedValue(new Error('internal'));
    await press(getButton('Aprobar'));
    await waitFor(() => expect(screenText()).toContain('Esta cuenta cambió y no pudimos volver a leerla.'));
    expectNoContactNorDecision();
  });

  it('gives the window and its reason back when it did not get there either', async () => {
    await page();
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    await press(getButton('Rechazar'));
    decide.reject.mockImplementation(async () => lost());
    await confirm('Faltan papeles');
    await waitFor(() => expect(readAccount).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!.value).toBe('Faltan papeles');
    expect(screenText()).toContain('+5351234567');
  });

  it('does not offer to suspend again a company that was suspended', async () => {
    actor.status = 'approved';
    details.mockResolvedValue(decision());
    await page();
    await press(await waitFor(() => getButton('Suspender')));
    decide.suspend.mockImplementation(async () => { actor.status = 'suspended'; lost(); });
    await confirm('Sin pago');
    await waitFor(() => expect(queryAllButtons('Reactivar')).toHaveLength(1));
    expect(dialog()).toBeNull();
  });

  it.each([
    ['of an ops function', new Refusal('raw', 'forbidden')],
    ['of the database', { code: '42501', message: 'raw' }],
  ])('a refusal %s says that nothing was written: it does not read the account again', async (_whose, refusal) => {
    await page();
    await waitFor(() => expect(screenText()).toContain('QA Contact'));
    decide.approve.mockImplementation(async () => { throw refusal; });
    await press(getButton('Aprobar'));
    await flush();
    expect(screenText()).toContain('QA Contact');
    expect(readAccount).toHaveBeenCalledTimes(1);
  });
});

describe('00812 an answer that arrives late', () => {
  function host() {
    let refresh!: () => void;
    function Host() {
      const [, setCount] = useState(0);
      refresh = () => setCount(count => count + 1);
      return <AdminToastProvider><Business /></AdminToastProvider>;
    }
    return { Host, go: (id: string) => act(async () => { actor.id = id; refresh(); }) };
  }

  it('the company of before does not take the place of the one on screen', async () => {
    let answerFirst!: (value: object) => void;
    readAccount.mockReturnValueOnce(new Promise(resolve => { answerFirst = resolve; }))
      .mockImplementation(async () => ({ ...company(), name: 'Second Company' }));
    const { Host, go } = host();
    await renderScreen(Host);
    const first = company();
    await go('second');
    await waitFor(() => expect(screenText()).toContain('Second Company'));
    await act(async () => { answerFirst(first); });
    expect(screenText()).toContain('Second Company');
    expect(screenText()).not.toContain('QA Company');
  });

  it('the window to reject a company does not stay open on another one', async () => {
    const { Host, go } = host();
    await renderScreen(Host);
    await press(await waitFor(() => getButton('Rechazar')));
    await typeInto(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, 'Es de la primera');
    await go('second');
    await waitFor(() => expect(getButton('Rechazar')).toBeDefined());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await press(getButton('Rechazar'));
    expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!.value).toBe('');
  });

  it('a decision it already knows is not forgotten when the next read of it fails', async () => {
    details.mockResolvedValueOnce(decision({ resolution: 'rejected', contact_erased: true })).mockRejectedValue(new Error('internal'));
    await page();
    await waitFor(() => expect(readAccount).toHaveBeenCalledTimes(2));
    await flush();
    expectNoContactNorDecision();
    expect(screenText()).toContain('Rechazada el');
  });
});
