// ============================================================
// The shared cards, fields and sheets of @tricigo/ui use the brand's dark
// surfaces, and the text on them stays readable (TG-101).
//
// In the dark theme the passenger's screens are the brand's navy (#0A0E1A,
// Screen bg="cuban"), but the shared components were neutral grays: Card
// #262626 (dark:bg-neutral-800), Input #141418, BottomSheet #171717
// (dark:bg-neutral-900) and DraggableSheet #141418. They now take cubanDark:
// elev1 #11172A for cards and fields, paper #0A0E1A for the sheets (darker than
// the grays they replace, so their text gains contrast, and a card on a sheet
// still stands out), and the opaque border #232839 (cubanDark.line over elev1).
// The same goes for the surfaces other shared components draw themselves: the
// vehicle chips of the two fleet forms, the service card, the loading cards, the
// location box of the POI sheet and the filter bar of the trip history.
//
// @tricigo/ui has no test runner of its own; like cardTints.test.ts, this runs
// in the driver, whose Tailwind config compiles packages/ui with the same preset
// as the passenger's. The classes are resolved with NativeWind's compiler in
// the dark scheme (support/nativewindColors), since react-native-web ignores them.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { View } from 'react-native';
import { colors, cubanDark, cubanLight, midnightEmber } from '@tricigo/theme';
import { getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import type { DriverFleet } from '@tricigo/types';
import { Card } from '@tricigo/ui/Card';
import { Input } from '@tricigo/ui/Input';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';
import { Text, type TextProps } from '@tricigo/ui/Text';
import { FleetEditForm, type FleetEditFormProps } from '@tricigo/ui/fleet/FleetEditForm';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FleetRequestForm } from '@tricigo/ui/fleet/FleetRequestForm';
import { HistoryFilters } from '@tricigo/ui/HistoryFilters';
import { ServiceTypeCard } from '@tricigo/ui/ServiceTypeCard';
import { SkeletonBalance, SkeletonCard } from '@tricigo/ui/Skeleton';
import { SubmitPoiSheet } from '@tricigo/ui/SubmitPoiSheet';
import {
  allClasses,
  backgroundBehind,
  classesOf,
  compileNativewind,
  contrast,
  hex,
  over,
  paints,
  parseColor,
  textColor,
  type NativewindResolver,
  type Rgba,
} from './support/nativewindColors';

// The screen-test stubs are always light; these surfaces are about the dark theme,
// where react-native and NativeWind both answer dark.
vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  useColorScheme: () => 'dark',
}));

vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: 'dark', setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));

// The screen-test stub of the sheet drops its background style; this one paints it.
vi.mock('@gorhom/bottom-sheet', async () => {
  const React = await import('react');
  const { View: RNView, ScrollView } = await import('react-native');
  type Props = { children?: React.ReactNode; backgroundStyle?: object };
  const Sheet = React.forwardRef<unknown, Props>(function Sheet({ children, backgroundStyle }, ref) {
    React.useImperativeHandle(ref, () => ({ snapToIndex: () => undefined }));
    return React.createElement(RNView, { testID: 'sheet-background', style: backgroundStyle }, children);
  });
  return {
    default: Sheet,
    BottomSheetScrollView: ({ children }: Props) => React.createElement(ScrollView, null, children),
    BottomSheetBackdrop: () => null,
  };
});

const ELEV1 = parseColor(cubanDark.bg.elev1)!;
const ELEV2 = parseColor(cubanDark.bg.elev2)!;
const PAPER = parseColor(cubanDark.bg.paper)!;
const CREAM = parseColor(cubanLight.bg.paper)!;
const BORDER = parseColor(cubanDark.border)!;
// Screen defaults to navy paper. Keep the old gray as an extra contrast check.
const PAGES: Rgba[] = [parseColor(cubanDark.bg.paper)!, parseColor('#171717')!];

// The text colors of @tricigo/ui's Text. `inverse` is white for dark-on-light
// use and is not listed: it reads even better.
const TEXT_COLORS: NonNullable<TextProps['color']>[] = ['primary', 'secondary', 'tertiary', 'muted', 'accent', 'error', 'success'];

async function compiled(root: Element): Promise<NativewindResolver> {
  return compileNativewind(allClasses(root));
}

function byTestId(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`No element with testID ${id}`);
  return el;
}

/** The worst contrast of `el`'s text over every page it can sit on. */
function worstContrast(el: HTMLElement, nw: NativewindResolver) {
  const text = textColor(el, nw, 'dark');
  if (!text) throw new Error(`«${el.textContent}» has no color`);
  return PAGES.map((page) => {
    const bg = backgroundBehind(el, nw, 'dark', page);
    const ink = over(text.color, bg);
    return { ratio: contrast(ink, bg), why: `${hex(ink)} (${text.from}) on ${hex(bg)}` };
  }).reduce((a, b) => (b.ratio < a.ratio ? b : a));
}

function expectColor(actual: { color: Rgba; from: string } | null, expected: Rgba) {
  expect(actual && hex(actual.color), actual?.from).toBe(hex(expected));
}

describe('Card in the dark theme', () => {
  it.each(['elevated', 'outlined', 'filled', 'surface'] as const)('%s is the navy elev1 surface', async (variant) => {
    const { container } = await renderScreen(Card, { variant, testID: 'card', children: null });
    const nw = await compiled(container);
    expectColor(paints(byTestId('card'), 'backgroundColor', nw, 'dark'), ELEV1);
  });

  it.each(['elevated', 'outlined', 'surface'] as const)('%s has the brand border', async (variant) => {
    const { container } = await renderScreen(Card, { variant, testID: 'card', children: null });
    const nw = await compiled(container);
    expectColor(paints(byTestId('card'), 'borderColor', nw, 'dark'), BORDER);
  });

  it.each(TEXT_COLORS)('Text color="%s" on it reads at 4.5:1 or more', async (color) => {
    const { container } = await renderScreen(() => (
      <Card variant="elevated">
        <Text color={color}>Texto de prueba</Text>
      </Card>
    ));
    const nw = await compiled(container);
    const m = worstContrast(getByText('Texto de prueba'), nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Input in the dark theme', () => {
  it('is a navy elev1 field', async () => {
    const { container } = await renderScreen(Input, { label: 'Nombre', placeholder: 'Tu nombre' });
    const nw = await compiled(container);
    const field = document.querySelector('input')!.parentElement!;
    expectColor(paints(field, 'backgroundColor', nw, 'dark'), ELEV1);
  });

  // The placeholder color belongs to TG-100 and is not checked here.
  it.each([
    ['the label', { label: 'Nombre' }, 'Nombre'],
    ['the hint', { label: 'Nombre', hint: 'Como en tu carné' }, 'Como en tu carné'],
    ['the error', { label: 'Nombre', error: 'Falta el nombre' }, 'Falta el nombre'],
  ] as const)('%s reads at 4.5:1 or more', async (_what, props, text) => {
    const { container } = await renderScreen(Input, props);
    const nw = await compiled(container);
    const m = worstContrast(getByText(text), nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });

  it('the typed text reads at 4.5:1 or more', async () => {
    const { container } = await renderScreen(Input, { label: 'Nombre', defaultValue: 'Ana' });
    const nw = await compiled(container);
    const m = worstContrast(document.querySelector('input')!, nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});

describe('sheets in the dark theme', () => {
  it('BottomSheet is the navy paper surface, and its text reads at 4.5:1 or more', async () => {
    await renderScreen(() => (
      <BottomSheet visible onClose={() => undefined}>
        {TEXT_COLORS.map((color) => (
          <Text key={color} color={color}>{`Texto ${color}`}</Text>
        ))}
      </BottomSheet>
    ));
    const nw = await compiled(document.body);
    const sheet = getByText('Texto primary').parentElement!;
    expectColor(paints(sheet, 'backgroundColor', nw, 'dark'), PAPER);
    for (const color of TEXT_COLORS) {
      const m = worstContrast(getByText(`Texto ${color}`), nw);
      expect(m.ratio, `${color}: ${m.why}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('DraggableSheet (theme="dark") is the navy paper surface with the brand border', async () => {
    await renderScreen(() => (
      <DraggableSheet snapPoints={['50%']} theme="dark">
        <View />
      </DraggableSheet>
    ));
    const nw = await compiled(document.body);
    const sheet = byTestId('sheet-background');
    expectColor(paints(sheet, 'backgroundColor', nw, 'dark'), PAPER);
    expectColor(paints(sheet, 'borderColor', nw, 'dark'), BORDER);
  });

  // TG-104: white, the home of the driver had a white frame around its cream card.
  it('DraggableSheet (theme="light") is the cream of the page', async () => {
    await renderScreen(() => (
      <DraggableSheet snapPoints={['50%']} theme="light">
        <View />
      </DraggableSheet>
    ));
    const nw = await compiled(document.body);
    expectColor(paints(byTestId('sheet-background'), 'backgroundColor', nw, 'light'), CREAM);
  });

  // Only the driver uses DraggableSheet (home, trip, trip complete), with the
  // Midnight Ember text colors. The tertiary one was 4.42:1 on #141418 and would
  // be 4.29:1 on elev1; on paper it is 4.64:1.
  it.each([
    ['map text primary', midnightEmber.map.text.primary],
    ['map text secondary', midnightEmber.map.text.secondary],
    ['map text tertiary', midnightEmber.map.text.tertiary],
    ['state info', midnightEmber.state.info],
    ['state danger', midnightEmber.state.danger],
  ])("the driver's %s on DraggableSheet reads at 4.5:1 or more", async (_what, color) => {
    await renderScreen(() => (
      <DraggableSheet snapPoints={['50%']} theme="dark">
        <Text style={{ color }}>Texto del viaje</Text>
      </DraggableSheet>
    ));
    const nw = await compiled(document.body);
    const m = worstContrast(getByText('Texto del viaje'), nw);
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});

/** The texts under `root`: the elements that hold a text node of their own. */
function textsIn(root: Element): HTMLElement[] {
  return [root, ...root.querySelectorAll('*')].filter((el): el is HTMLElement =>
    Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
  );
}

/** Every text under `root` reads at 4.5:1 or more. */
function expectReadable(root: Element, nw: NativewindResolver) {
  const texts = textsIn(root);
  expect(texts.length).toBeGreaterThan(0);
  for (const el of texts) {
    const m = worstContrast(el, nw);
    expect(m.ratio, `«${el.textContent}»: ${m.why}`).toBeGreaterThanOrEqual(4.5);
  }
}

/** The element under `root`, or `root`, that paints the background. */
function faceOf(root: HTMLElement, nw: NativewindResolver): HTMLElement {
  const face = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].find((el) =>
    paints(el, 'backgroundColor', nw, 'dark'),
  );
  if (!face) throw new Error(`«${root.textContent}» paints no background`);
  return face;
}

const FLEET: DriverFleet = {
  id: '33333333-3333-4333-8333-333333333333',
  corporate_account_id: '44444444-4444-4444-8444-444444444444',
  name: 'TaxiHabana',
  city: 'La Habana',
  vehicle_count_estimate: 12,
  vehicle_types: ['triciclo_basico'],
  operating_zones: ['Vedado'],
  estimated_rides_per_day_per_vehicle: 8,
  operating_hours_start: '06:00:00',
  operating_hours_end: '22:00:00',
  notes: null,
  created_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z', last_change: 'v1',
};

function renderFleetEdit() {
  const screen = {
    view: { kind: 'ready', ownerFleet: { fleet: FLEET, members: [] } },
    reload: async () => undefined,
  } as unknown as FleetEditFormProps['screen'];
  return renderScreen(FleetEditForm, { screen, onBack: () => undefined, onSaved: () => undefined });
}

function renderFleetRequest() {
  return renderScreen(FleetRequestForm, { ownerUserId: 'owner', ownerPhone: '', requestStore: AsyncStorage, onSubmitted: () => undefined });
}

// The vehicle types that are not chosen: FLEET has the tricycle, a new request none.
describe.each([
  ['edit a fleet', renderFleetEdit, ['Moto', 'Auto', 'Cargo']],
  ['request a fleet', renderFleetRequest, ['Triciclo', 'Moto', 'Auto', 'Cargo']],
])('the form to %s in the dark theme', (_name, render, unselected) => {
  it('has navy elev1 vehicle chips with the brand border, and their text reads', async () => {
    const { container } = await render();
    const nw = await compiled(container);
    for (const label of unselected) {
      const chip = getByText(label).closest<HTMLElement>('[role="checkbox"]')!;
      expectColor(paints(faceOf(chip, nw), 'backgroundColor', nw, 'dark'), ELEV1);
      expectColor(paints(faceOf(chip, nw), 'borderColor', nw, 'dark'), BORDER);
      expectReadable(chip, nw);
    }
  });

  it('has navy elev1 text fields that keep their focus border, and the typed text reads', async () => {
    const { container } = await render();
    const nw = await compiled(container);
    const fields = Array.from(container.querySelectorAll('input'));
    expect(fields.length).toBeGreaterThanOrEqual(7);
    for (const field of fields) {
      const box = field.parentElement!;
      expectColor(paints(box, 'backgroundColor', nw, 'dark'), ELEV1);
      expect(classesOf(box)).toContain('focus:border-primary-500');
      const m = worstContrast(field, nw);
      expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('the form to edit a fleet, with errors, in the dark theme', () => {
  it('marks the field in red on the same navy surface, and the messages read', async () => {
    const screen = {
      view: { kind: 'ready', ownerFleet: { fleet: { ...FLEET, name: '', vehicle_types: [] }, members: [] } },
      reload: async () => undefined,
    } as unknown as FleetEditFormProps['screen'];
    const { container } = await renderScreen(FleetEditForm, { screen, onBack: () => undefined, onSaved: () => undefined });
    await press(getButton(tr('fleet.edit_save', { ns: 'driver' })));
    const nw = await compiled(container);
    const box = container.querySelector('input')!.parentElement!;
    expectColor(paints(box, 'backgroundColor', nw, 'dark'), ELEV1);
    expect(paints(box, 'borderColor', nw, 'dark')?.from).toBe('border-error');
    // The field and the two standalone messages use the same red for dark surfaces (TG-100).
    const messages = [
      [tr('fleet.edit_name_required', { ns: 'driver' }), colors.error.onDark],
      [tr('fleet.edit_vehicle_types_required', { ns: 'driver' }), colors.error.onDark],
      [tr('fleet.add_driver_fix_fields', { ns: 'driver' }), colors.error.onDark],
    ] as const;
    const texts = textsIn(container);
    const errorInks = new Set(messages.map(([, ink]) => hex(parseColor(ink)!)));
    expect(texts.filter((el) => {
      const paint = textColor(el, nw, 'dark');
      return paint && errorInks.has(hex(paint.color));
    })).toHaveLength(3);
    for (const [message, ink] of messages) {
      const el = getByText(message);
      expectColor(textColor(el, nw, 'dark'), parseColor(ink)!);
      const m = worstContrast(el, nw);
      expect(m.ratio, `«${el.textContent}»: ${m.why}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('the box around each driver of the fleet request in the dark theme', () => {
  it('has the brand border', async () => {
    const { container } = await renderFleetRequest();
    const nw = await compiled(container);
    let box: Element | null = getByText(tr('fleet.request_driver_row', { ns: 'driver', row: 1 }));
    while (box && !classesOf(box).includes('border')) box = box.parentElement;
    expectColor(paints(box!, 'borderColor', nw, 'dark'), BORDER);
  });
});

describe('ServiceTypeCard in the dark theme', () => {
  const props = { slug: 'triciclo_basico', name: 'Triciclo', icon: { uri: 'x' }, priceHint: '~150 CUP', maxPassengers: 2 };

  it('is the navy elev1 card with the brand border when it is not selected, and its text reads', async () => {
    const { container } = await renderScreen(ServiceTypeCard, props);
    const nw = await compiled(container);
    const card = faceOf(container, nw);
    expectColor(paints(card, 'backgroundColor', nw, 'dark'), ELEV1);
    expectColor(paints(card, 'borderColor', nw, 'dark'), BORDER);
    expectReadable(card, nw);
  });

  it('keeps its orange border when it is selected, and its text reads', async () => {
    const { container } = await renderScreen(ServiceTypeCard, { ...props, selected: true });
    const nw = await compiled(container);
    const card = faceOf(container, nw);
    expect(paints(card, 'borderColor', nw, 'dark')?.from).toBe('!border-primary-500');
    expectReadable(card, nw);
  });
});

describe('loading cards in the dark theme', () => {
  it.each([
    ['SkeletonCard', SkeletonCard],
    ['SkeletonBalance', SkeletonBalance],
  ])('%s is the navy elev1 surface, like the card it stands for', async (_name, Skeleton) => {
    const { container } = await renderScreen(Skeleton);
    const nw = await compiled(container);
    expectColor(paints(container.firstElementChild!, 'backgroundColor', nw, 'dark'), ELEV1);
  });
});

describe('SubmitPoiSheet in the dark theme', () => {
  it('draws the location on a navy elev1 box, and it reads', async () => {
    await renderScreen(SubmitPoiSheet, {
      visible: true,
      onClose: () => undefined,
      lat: 23.1,
      lng: -82.3,
      address: 'Calle 23 entre L y M',
      supabase: { rpc: async () => ({ data: null, error: null }) },
    });
    const nw = await compiled(document.body);
    const box = getByText('Calle 23 entre L y M').parentElement!;
    expectColor(paints(box, 'backgroundColor', nw, 'dark'), ELEV1);
    expectReadable(box, nw);
  });
});

describe('HistoryFilters (dark) in the dark theme', () => {
  // The passenger's trip history, on the navy page. The chips have no border, so
  // they are elev2, like the export button and the payment pill of that screen.
  it('is the navy page color with elev2 chips, and their text reads', async () => {
    const labels = {
      filters: 'Filtros',
      all: 'Todos',
      completed: 'Completados',
      canceled: 'Cancelados',
      serviceType: 'Servicio',
      paymentMethod: 'Pago',
      clearFilters: 'Limpiar',
    };
    const { container } = await renderScreen(HistoryFilters, {
      filters: {},
      onFilterChange: () => undefined,
      serviceTypes: [{ value: 'moto_standard', label: 'Moto' }],
      labels,
      dark: true,
    });
    await press(getButton(labels.filters));
    await press(getButton(labels.serviceType));
    const nw = await compiled(container);
    expectColor(paints(container.firstElementChild!, 'backgroundColor', nw, 'dark'), PAPER);
    expectReadable(getButton(labels.filters), nw);
    for (const label of [labels.completed, labels.canceled, labels.serviceType, 'Moto']) {
      const chip = getByText(label).parentElement!;
      expectColor(paints(chip, 'backgroundColor', nw, 'dark'), ELEV2);
      expectReadable(chip, nw);
    }
  });
});
