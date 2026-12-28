// ============================================================
// Panel: the vehicle review queue (app/vehicle-review/page.tsx, 00745).
//
// The page, the card (components/vehicles/VehicleReviewCard.tsx) and
// vehicleReviewService run for real against a fake backend that answers
// ops_vehicles and ops_review_vehicle as the migration does. What is checked:
// a decision is bound to the card the reviewer saw (its id and review_token),
// a rejection carries the reason the driver reads, a stale card reloads the
// list instead of deciding, a plate to confirm offers only the confirmation,
// and a role without drivers.review sees no action.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton,
  getField,
  isDisabled,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  typeInto,
  waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { VehicleReviewCard as VehicleCard, VehicleReviewDocument } from '@tricigo/api';
import type { DocumentType } from '@tricigo/types';

vi.mock('next/link', () => ({
  default: ({ href, children, title }: { href: string; children?: ReactNode; title?: string }) => (
    <a href={href} title={title}>
      {children}
    </a>
  ),
}));

const panel = vi.hoisted(() => ({ role: 'operator' as string }));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: panel.role, loading: false }),
}));

import VehicleReviewPage from '@/app/vehicle-review/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function Page() {
  return (
    <AdminToastProvider>
      <VehicleReviewPage />
    </AdminToastProvider>
  );
}

const a = (key: string, options: Record<string, unknown> = {}) => tr(key, { ...options, ns: 'admin' });

function doc(type: DocumentType, path: string, uploadedAt = '2026-12-08T15:00:00Z'): VehicleReviewDocument {
  return {
    id: `doc-${path}`,
    document_type: type,
    storage_path: path,
    mime_type: 'image/jpeg',
    uploaded_at: uploadedAt,
    is_verified: false,
    rejection_reason: null,
  };
}

/** A pending auto of an approved driver, with its photo and circulación. */
function pendingCard(overrides: Partial<VehicleCard> = {}): VehicleCard {
  return {
    id: 'veh-1',
    driver_id: 'dp-1',
    type: 'auto',
    make: 'Lada',
    model: '2107',
    year: 1988,
    color: 'Blanco',
    plate_number: 'P372819',
    has_plate: true,
    capacity: 4,
    photo_url: null,
    accepts_cargo: false,
    is_active: false,
    review_status: 'pending',
    review_reason: null,
    reviewed_at: null,
    removed_at: null,
    created_at: '2026-12-08T14:00:00Z',
    plate_confirmed: false,
    review_token: 'token-1',
    plate_to_confirm: false,
    driver: { id: 'dp-1', user_id: 'u-1', full_name: 'Ana Pérez', phone: '+5355550199', status: 'approved' },
    documents: [
      doc('vehicle_photo', 'driver-docs/dp-1/vehicle_photo/a.jpg'),
      doc('vehicle_registration', 'driver-docs/dp-1/vehicle_registration/b.jpg'),
    ],
    license: { id: 'lic-1', storage_path: 'driver-docs/dp-1/drivers_license/c.jpg', mime_type: 'image/jpeg', uploaded_at: '2026-06-01T10:00:00Z', is_verified: true },
    same_plate: [],
    ...overrides,
  };
}

/** An approved moto whose plate another account also has: the plate is to confirm. */
function plateToConfirmCard(): VehicleCard {
  return pendingCard({
    id: 'veh-2',
    driver_id: 'dp-2',
    type: 'moto',
    make: 'Suzuki',
    model: 'GN 125',
    plate_number: 'M100100',
    is_active: true,
    review_status: 'approved',
    reviewed_at: '2026-06-01T10:00:00Z',
    review_token: 'token-2',
    plate_to_confirm: true,
    driver: { id: 'dp-2', user_id: 'u-2', full_name: 'Beto Ruiz', phone: '+5355550198', status: 'approved' },
    same_plate: [
      {
        driver_id: 'dp-3',
        vehicle_id: 'veh-3',
        full_name: 'Carlos Díaz',
        review_status: 'approved',
        is_active: true,
        plate_confirmed: false,
      },
    ],
  });
}

let backend: FakeSupabase;
let queue: VehicleCard[];
let queueRequests: FakeRequest[];
let reviews: FakeRequest[];
let reviewAnswer: (req: FakeRequest) => Response;
let signRequests: FakeRequest[];

beforeEach(() => {
  panel.role = 'operator';
  backend = installFakeSupabase();
  queue = [];
  queueRequests = [];
  reviews = [];
  signRequests = [];
  reviewAnswer = () => json({ success: true, review_status: 'approved', chosen: false });
  backend.onPath('/rest/v1/rpc/ops_vehicles', (req) => {
    queueRequests.push(req);
    return json({ vehicles: queue });
  });
  backend.onPath('/rest/v1/rpc/ops_review_vehicle', (req) => {
    reviews.push(req);
    return reviewAnswer(req);
  });
  backend.onPath('/storage/v1/object/sign/driver-documents', (req) => {
    signRequests.push(req);
    const { paths } = req.body as { paths: string[] };
    return json(paths.map((path) => ({ error: null, path, signedURL: `/object/sign/driver-documents/${path}?token=t` })));
  });
});

/** waitFor with a deadline under vitest's 5 s test timeout: a failing check ends before the test does. */
const settle = <T,>(check: () => T): Promise<T> => waitFor(check, 3000);

/** The card of one vehicle, by what it says first: "<type> <plate>". */
function cardOf(label: string): HTMLElement {
  const card = document.body.querySelector<HTMLElement>(`article[aria-label="${label}"]`);
  if (!card) throw new Error(`no card ${label}. Screen text: «${screenText()}»`);
  return card;
}

function buttonIn(card: HTMLElement, name: string): HTMLElement | undefined {
  return Array.from(card.querySelectorAll<HTMLElement>('button')).find((b) => b.textContent?.trim() === name);
}

describe('panel: vehicle review queue', () => {
  it("shows each vehicle with its driver, its documents and the other accounts with the plate", async () => {
    queue = [pendingCard(), plateToConfirmCard()];
    await renderScreen(Page);

    await settle(() => cardOf('Auto P372819'));
    expect(queueRequests[0]!.body).toEqual({ p_driver_id: null });

    const pending = cardOf('Auto P372819');
    expect(pending.textContent).toContain('Ana Pérez');
    expect(pending.querySelector('a[href="/drivers/dp-1"]')).not.toBeNull();
    expect(pending.textContent).toContain(a('vehicle_review.status_pending'));
    expect(pending.textContent).toContain(a('vehicle_review.doc_vehicle_registration'));
    expect(pending.textContent).toContain(a('vehicle_review.doc_drivers_license'));

    const shared = cardOf('Moto M100100');
    expect(shared.textContent).toContain(a('vehicle_review.badge_plate_repeated'));
    expect(shared.textContent).toContain(a('vehicle_review.badge_plate_to_confirm'));
    expect(shared.textContent).toContain(a('vehicle_review.chosen'));
    expect(shared.querySelector('a[href="/drivers/dp-3"]')?.textContent).toBe('Carlos Díaz');
    expect(shared.textContent).toContain(a('vehicle_review.same_plate_works_with_it'));

    // Every document of the list is signed in one request.
    await settle(() => expect(pending.querySelector('img')).not.toBeNull());
    expect(signRequests).toHaveLength(1);
    expect((signRequests[0]!.body as { paths: string[] }).paths).toEqual(
      expect.arrayContaining([
        'driver-docs/dp-1/vehicle_photo/a.jpg',
        'driver-docs/dp-1/vehicle_registration/b.jpg',
        'driver-docs/dp-1/drivers_license/c.jpg',
      ]),
    );
  });

  it("approving sends the card's id and review token, then loads the queue again", async () => {
    queue = [pendingCard()];
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));

    queue = [];
    await press(buttonIn(cardOf('Auto P372819'), a('vehicle_review.approve'))!);

    await settle(() => expect(screenText()).toContain(a('vehicle_review.empty_title')));
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.body).toEqual({
      p_vehicle_id: 'veh-1',
      p_decision: 'approve',
      p_expected_token: 'token-1',
      p_reason: null,
    });
    expect(queueRequests).toHaveLength(2);
    expect(screenText()).toContain(a('vehicle_review.toast_approved'));
  });

  it('says when the approved vehicle became the one the driver works with', async () => {
    queue = [pendingCard()];
    reviewAnswer = () => json({ success: true, review_status: 'approved', chosen: true });
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));

    await press(buttonIn(cardOf('Auto P372819'), a('vehicle_review.approve'))!);

    await settle(() => expect(screenText()).toContain(a('vehicle_review.toast_approved_chosen')));
  });

  it('rejecting needs a reason of 3 characters, which goes to the driver', async () => {
    queue = [pendingCard()];
    reviewAnswer = () => json({ success: true, review_status: 'rejected', chosen: false });
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));

    await press(buttonIn(cardOf('Auto P372819'), a('vehicle_review.reject'))!);
    const confirm = getButton(a('vehicle_review.reject_confirm'));
    expect(isDisabled(confirm)).toBe(true);
    expect(screenText()).toContain(a('vehicle_review.reject_hint'));

    const field = getField(a('vehicle_review.reject_title'));
    await typeInto(field, ' ab ');
    expect(isDisabled(getButton(a('vehicle_review.reject_confirm')))).toBe(true);
    await press(getButton(a('vehicle_review.reject_confirm')));
    expect(reviews).toHaveLength(0);

    await typeInto(field, '  La foto no muestra la chapa  ');
    queue = [];
    await press(getButton(a('vehicle_review.reject_confirm')));

    await settle(() => expect(screenText()).toContain(a('vehicle_review.toast_rejected')));
    expect(reviews[0]!.body).toEqual({
      p_vehicle_id: 'veh-1',
      p_decision: 'reject',
      p_expected_token: 'token-1',
      p_reason: 'La foto no muestra la chapa',
    });
  });

  it('a vehicle that changed meanwhile is not decided: the stale text, and the list again', async () => {
    queue = [pendingCard()];
    reviewAnswer = () => json({ error: 'vehicle_changed', review_status: 'pending' });
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));

    // The driver uploaded another photo: the card comes back with a new token.
    queue = [pendingCard({ review_token: 'token-1b' })];
    await press(buttonIn(cardOf('Auto P372819'), a('vehicle_review.approve'))!);

    await settle(() => expect(screenText()).toContain(a('ops_errors.vehicle_changed')));
    await settle(() => expect(queueRequests).toHaveLength(2));
    expect(screenText()).not.toContain(a('vehicle_review.toast_approved'));

    // The next decision is bound to the card as it is now.
    reviewAnswer = () => json({ success: true, review_status: 'approved', chosen: false });
    await press(buttonIn(cardOf('Auto P372819'), a('vehicle_review.approve'))!);
    expect(reviews[1]!.body).toMatchObject({ p_expected_token: 'token-1b' });
  });

  it('a plate to confirm offers only the confirmation', async () => {
    queue = [plateToConfirmCard()];
    await renderScreen(Page);
    await settle(() => cardOf('Moto M100100'));
    const card = cardOf('Moto M100100');

    expect(buttonIn(card, a('vehicle_review.reject'))).toBeUndefined();
    expect(card.textContent).toContain(a('vehicle_review.plate_to_confirm_hint'));

    queue = [];
    await press(buttonIn(card, a('vehicle_review.confirm_plate'))!);

    await settle(() => expect(screenText()).toContain(a('vehicle_review.toast_plate_confirmed')));
    expect(reviews[0]!.body).toEqual({
      p_vehicle_id: 'veh-2',
      p_decision: 'approve',
      p_expected_token: 'token-2',
      p_reason: null,
    });
  });

  // 00856: the Moto Deportiva mark of an approved moto is decided on its own.
  describe('a moto marked as sport', () => {
    const sportCard = () => pendingCard({
      id: 'veh-9', type: 'moto', make: 'Yamaha', model: 'R6', plate_number: 'M900900', is_active: true,
      review_status: 'approved', plate_confirmed: true, review_token: 'token-9', sport_status: 'pending',
    });
    let sportReviews: FakeRequest[];
    /** The browser's answer for the photo of the moto: jsdom downloads no picture. */
    const photoAnswers = async (event: 'load' | 'error') => {
      const picture = await settle(() => {
        const img = cardOf('Moto M900900').querySelector('img');
        if (!img) throw new Error('the photo is not on the card yet');
        return img;
      });
      await act(async () => { picture.dispatchEvent(new Event(event)); });
    };
    const approveButton = () => buttonIn(cardOf('Moto M900900'), a('vehicle_review.sport_approve'))!;
    const rejectButton = () => buttonIn(cardOf('Moto M900900'), a('vehicle_review.sport_reject'))!;
    beforeEach(() => {
      sportReviews = [];
      backend.onPath('/rest/v1/rpc/ops_review_vehicle_sport', (req) => {
        sportReviews.push(req);
        const decision = (req.body as { p_decision: string }).p_decision;
        return json({ success: true, sport_status: decision === 'approve' ? 'approved' : 'rejected' });
      });
    });

    it('approves it bound to the card, and tells who reviews what it gets', async () => {
      queue = [sportCard()];
      await renderScreen(Page);
      await settle(() => cardOf('Moto M900900'));
      const card = cardOf('Moto M900900');
      expect(card.textContent).toContain(a('vehicle_review.sport_pending'));
      expect(card.textContent).toContain(a('vehicle_review.sport_review_hint'));
      expect(screenText()).toContain(a('vehicle_review.summary_sport_one', { count: 1 }));

      await photoAnswers('load');
      queue = [];
      await press(buttonIn(card, a('vehicle_review.sport_approve'))!);
      await settle(() => expect(screenText()).toContain(a('vehicle_review.toast_sport_approved')));
      expect(sportReviews[0]!.body).toEqual({
        p_vehicle_id: 'veh-9', p_decision: 'approve', p_expected_token: 'token-9', p_reason: null,
      });
      expect(reviews).toHaveLength(0);
    });

    it('rejects it only with a reason, which goes to the driver', async () => {
      queue = [sportCard()];
      await renderScreen(Page);
      await settle(() => cardOf('Moto M900900'));
      const card = cardOf('Moto M900900');
      await press(buttonIn(card, a('vehicle_review.sport_reject'))!);
      const confirm = () => buttonIn(cardOf('Moto M900900'), a('vehicle_review.reject_confirm'))!;
      expect(confirm().hasAttribute('disabled')).toBe(true);
      await typeInto(getField(a('vehicle_review.sport_reject_title')), 'Es una moto de 125');
      queue = [];
      await press(confirm());
      await settle(() => expect(screenText()).toContain(a('vehicle_review.toast_sport_rejected')));
      expect(sportReviews[0]!.body).toMatchObject({ p_decision: 'reject', p_reason: 'Es una moto de 125' });
    });

    it('without a photo it can only be refused, and says why', async () => {
      // photo_url is a column nothing writes or shows here: it does not count as a photo.
      queue = [{ ...sportCard(), photo_url: 'https://old.example/moto.jpg', documents: [] }];
      await renderScreen(Page);
      await settle(() => cardOf('Moto M900900'));
      const card = cardOf('Moto M900900');
      expect(card.textContent).toContain(a('vehicle_review.sport_photo_missing'));
      expect(buttonIn(card, a('vehicle_review.sport_approve'))!.hasAttribute('disabled')).toBe(true);
      expect(buttonIn(card, a('vehicle_review.sport_reject'))!.hasAttribute('disabled')).toBe(false);
    });

    it('a photo that could not be opened is not approved', async () => {
      queue = [sportCard()];
      backend.onPath('/storage/v1/object/sign/driver-documents', (req) =>
        json((req.body as { paths: string[] }).paths.map((path) => ({ error: 'Object not found', path, signedURL: null }))));
      await renderScreen(Page);
      await settle(() => expect(cardOf('Moto M900900').textContent).toContain(a('vehicle_review.doc_load_error')));
      expect(buttonIn(cardOf('Moto M900900'), a('vehicle_review.sport_approve'))!.hasAttribute('disabled')).toBe(true);
      expect(buttonIn(cardOf('Moto M900900'), a('vehicle_review.sport_reject'))!.hasAttribute('disabled')).toBe(false);
    });

    it('waits until the photo is on the screen', async () => {
      queue = [sportCard()];
      await renderScreen(Page);
      await settle(() => expect(cardOf('Moto M900900').querySelector('img')).not.toBeNull());
      expect(approveButton().hasAttribute('disabled')).toBe(true);
      expect(rejectButton().hasAttribute('disabled')).toBe(false);
      await photoAnswers('load');
      expect(approveButton().hasAttribute('disabled')).toBe(false);
    });

    it('a photo with a signed link that does not load is not approved, and says so', async () => {
      queue = [sportCard()];
      await renderScreen(Page);
      await photoAnswers('error');
      expect(cardOf('Moto M900900').textContent).toContain(a('vehicle_review.doc_load_error'));
      expect(approveButton().hasAttribute('disabled')).toBe(true);
      await press(approveButton());
      expect(sportReviews).toHaveLength(0);
      expect(rejectButton().hasAttribute('disabled')).toBe(false);
    });

    it('a photo saved as a PDF opens in another tab, so its link is enough', async () => {
      const card = sportCard();
      queue = [{ ...card, documents: card.documents.map((d) => ({ ...d, storage_path: `${d.storage_path}.pdf` })) }];
      await renderScreen(Page);
      await settle(() => expect(cardOf('Moto M900900').textContent).toContain(a('vehicle_review.doc_open')));
      expect(approveButton().hasAttribute('disabled')).toBe(false);
    });

    it('says what the server answers when the photo went away', async () => {
      queue = [sportCard()];
      backend.onPath('/rest/v1/rpc/ops_review_vehicle_sport', () => json({ error: 'vehicle_photo_missing' }));
      await renderScreen(Page);
      await settle(() => cardOf('Moto M900900'));
      expect(cardOf('Moto M900900').textContent).not.toContain(a('vehicle_review.sport_photo_missing'));
      await photoAnswers('load');
      await press(buttonIn(cardOf('Moto M900900'), a('vehicle_review.sport_approve'))!);
      await settle(() => expect(screenText()).toContain(a('ops_errors.vehicle_photo_missing')));
    });

    it('shows no sport decision while the moto itself is in review', async () => {
      queue = [sportCard()].map((c) => ({ ...c, review_status: 'pending' as const }));
      await renderScreen(Page);
      await settle(() => cardOf('Moto M900900'));
      expect(buttonIn(cardOf('Moto M900900'), a('vehicle_review.sport_approve'))).toBeUndefined();
    });
  });

  it('shows the refusal when another account is online with the plate', async () => {
    queue = [plateToConfirmCard()];
    reviewAnswer = () => json({ error: 'plate_in_use_elsewhere' });
    await renderScreen(Page);
    await settle(() => cardOf('Moto M100100'));

    await press(buttonIn(cardOf('Moto M100100'), a('vehicle_review.confirm_plate'))!);

    await settle(() => expect(screenText()).toContain(a('ops_errors.plate_in_use_elsewhere')));
    // Not stale: the list is not loaded again.
    expect(queueRequests).toHaveLength(1);
  });

  it('approval waits for the photo and the circulación of the vehicle', async () => {
    queue = [pendingCard({ documents: [doc('vehicle_photo', 'driver-docs/dp-1/vehicle_photo/a.jpg')] })];
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));
    const card = cardOf('Auto P372819');

    expect(isDisabled(buttonIn(card, a('vehicle_review.approve'))!)).toBe(true);
    expect(card.textContent).toContain(a('vehicle_review.docs_missing_hint'));
    // It can still be rejected, so the driver uploads what is missing.
    expect(isDisabled(buttonIn(card, a('vehicle_review.reject'))!)).toBe(false);
  });

  it('a vehicle without a plate asks for the circulación or the purchase invoice', async () => {
    queue = [
      pendingCard({
        type: 'triciclo',
        has_plate: false,
        plate_number: 'Sin chapa',
        documents: [doc('vehicle_photo', 'driver-docs/dp-1/vehicle_photo/a.jpg')],
      }),
    ];
    await renderScreen(Page);
    await settle(() => cardOf(`Triciclo ${a('vehicle_review.no_plate')}`));
    const card = cardOf(`Triciclo ${a('vehicle_review.no_plate')}`);

    expect(card.textContent).toContain(a('vehicle_review.doc_vehicle_registration_no_plate'));
    expect(card.textContent).toContain(a('vehicle_review.docs_missing_hint_no_plate'));
    expect(isDisabled(buttonIn(card, a('vehicle_review.approve'))!)).toBe(true);
  });

  // TG-4 (00782): a cyclist was approved without a driver's license; his moto needs one.
  it("a motor vehicle waits for the driver's newest license to be verified", async () => {
    const base = pendingCard();
    queue = [pendingCard({ license: base.license ? { ...base.license, is_verified: false } : null })];
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));
    const card = cardOf('Auto P372819');

    expect(card.textContent).toContain(a('vehicle_review.license_missing_hint'));
    expect(isDisabled(buttonIn(card, a('vehicle_review.approve'))!)).toBe(true);
  });

  it("a motor vehicle waits for the driver's license", async () => {
    queue = [pendingCard({ license: null })];
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));
    const card = cardOf('Auto P372819');

    expect(card.textContent).toContain(a('vehicle_review.license_missing_hint'));
    expect(isDisabled(buttonIn(card, a('vehicle_review.approve'))!)).toBe(true);
    expect(isDisabled(buttonIn(card, a('vehicle_review.reject'))!)).toBe(false);
  });

  // TG-4 on TG-6 (00782): a bicycle has no circulación; the server approves it on its photo alone.
  it('a bicycle is approved on its photo alone and asks for no circulación', async () => {
    queue = [
      pendingCard({
        type: 'bicicleta',
        make: '',
        model: '',
        year: 0,
        capacity: 0,
        has_plate: false,
        plate_number: 'Sin chapa',
        accepts_cargo: true,
        documents: [doc('vehicle_photo', 'driver-docs/dp-1/vehicle_photo/a.jpg')],
      }),
    ];
    await renderScreen(Page);
    const label = `${a('drivers.type_bicicleta')} ${a('vehicle_review.no_plate')}`;
    await settle(() => cardOf(label));
    const card = cardOf(label);

    expect(card.textContent).not.toContain(a('vehicle_review.doc_vehicle_registration'));
    expect(card.textContent).not.toContain(a('vehicle_review.doc_vehicle_registration_no_plate'));
    expect(isDisabled(buttonIn(card, a('vehicle_review.approve'))!)).toBe(false);
    // No year 0, no "0 passengers", no lone separator with an empty make and model (TG4-R07).
    expect(card.textContent).not.toContain(a('vehicle_review.capacity', { n: 0 }));
    expect(card.textContent).not.toMatch(/(^|[^0-9])0 ·/);
    expect(card.textContent).not.toContain('·  ');
  });

  // Review pr1551-tg4-v1 R01: a bicycle asks for no driver's license, so the card does not list it as missing.
  it("a bicycle without a driver's license shows no missing license", async () => {
    queue = [
      pendingCard({
        type: 'bicicleta',
        make: '',
        model: '',
        year: 0,
        capacity: 0,
        has_plate: false,
        plate_number: 'Sin chapa',
        accepts_cargo: true,
        license: null,
        documents: [doc('vehicle_photo', 'driver-docs/dp-1/vehicle_photo/a.jpg')],
      }),
    ];
    await renderScreen(Page);
    const label = `${a('drivers.type_bicicleta')} ${a('vehicle_review.no_plate')}`;
    await settle(() => cardOf(label));
    const card = cardOf(label);

    expect(card.textContent).not.toContain(a('vehicle_review.doc_drivers_license'));
    expect(card.textContent).not.toContain(a('vehicle_review.license_missing_hint'));
    expect(isDisabled(buttonIn(card, a('vehicle_review.approve'))!)).toBe(false);
  });

  it("a motor vehicle without a driver's license lists it as missing", async () => {
    queue = [pendingCard({ license: null })];
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));
    const card = cardOf('Auto P372819');

    expect(card.textContent).toContain(`${a('vehicle_review.doc_drivers_license')}${a('vehicle_review.doc_missing')}`);
  });

  it('a role without drivers.review sees the vehicles and no action', async () => {
    panel.role = 'marketing';
    queue = [pendingCard(), plateToConfirmCard()];
    await renderScreen(Page);
    await settle(() => cardOf('Auto P372819'));

    for (const name of [a('vehicle_review.approve'), a('vehicle_review.reject'), a('vehicle_review.confirm_plate')]) {
      expect(queryAllButtons(name)).toHaveLength(0);
    }
  });

  it('says so when nothing waits for review', async () => {
    await renderScreen(Page);
    await settle(() => expect(screenText()).toContain(a('vehicle_review.empty_title')));
    expect(screenText()).toContain(a('vehicle_review.empty_body'));
  });

  it('says the page is not available yet while 00745 is not applied', async () => {
    backend.onPath('/rest/v1/rpc/ops_vehicles', () =>
      json(
        { code: 'PGRST202', details: null, hint: null, message: 'Could not find the function public.ops_vehicles(p_driver_id) in the schema cache' },
        { status: 404 },
      ),
    );
    await renderScreen(Page);

    await settle(() => expect(screenText()).toContain(a('vehicle_review.error_title')));
    expect(screenText()).toContain(a('ops_errors.VEHICLES_UNAVAILABLE'));
  });
});
