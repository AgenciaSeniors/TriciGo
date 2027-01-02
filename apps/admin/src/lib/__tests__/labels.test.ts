// The labels the panel prints instead of stored codes (TG-144).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TRICIGO_CATEGORIES } from '@tricigo/api';
import { CUBA_MUNICIPALITIES, CUBA_PROVINCES } from '@tricigo/utils';
import en from '../../../../../packages/i18n/src/locales/en/admin.json';
import es from '../../../../../packages/i18n/src/locales/es/admin.json';
import pt from '../../../../../packages/i18n/src/locales/pt/admin.json';
import * as labels from '../labels';
import { rideTypeLabel } from '../rideType';
import { getStatusLabel } from '../status-registry';

const repo = (path: string) => resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..', path);

function lookup(locale: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], locale);
}

/** The panel's t(): Spanish, with the default when the key is missing. */
const t = (key: string, options?: { defaultValue?: string }) => {
  const text = lookup(es, key);
  return typeof text === 'string' ? text : options?.defaultValue ?? key;
};

const MAPS = Object.entries(labels).filter(
  (pair): pair is [string, Record<string, labels.LabelEntry>] => pair[0].endsWith('_LABEL') && typeof pair[1] === 'object',
);

/** The values inside the quotes of the first match of `re` in a file. */
function quoted(path: string, re: RegExp): string[] {
  const match = re.exec(readFileSync(repo(path), 'utf8'));
  if (!match) throw new Error(`${re} not found in ${path}`);
  return [...match[1]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]!);
}

describe('label maps', () => {
  it.each(MAPS)('%s: every entry is in es, en and pt, and the fallback is the Spanish text', (_name, map) => {
    expect(Object.keys(map).length).toBeGreaterThan(0);
    for (const [value, entry] of Object.entries(map)) {
      expect(lookup(es, entry.key), `es ${entry.key}`).toBe(entry.fallback);
      expect(lookup(en, entry.key), `en ${entry.key}`).toEqual(expect.any(String));
      expect(lookup(pt, entry.key), `pt ${entry.key}`).toEqual(expect.any(String));
      expect(entry.fallback, value).not.toMatch(/_/);
    }
  });

  it.each(MAPS)('%s: a value nobody named reads "Otro", a missing one "—"', (_name, map) => {
    expect(labels.labelFor(t, map, 'some_future_code')).toBe('Otro');
    expect(labels.labelFor(t, map, 'constructor')).toBe('Otro');
    expect(labels.labelFor(t, map, null)).toBe('—');
  });

  it('names every place category', () => {
    expect(Object.keys(labels.POI_CATEGORY_LABEL).sort()).toEqual([...TRICIGO_CATEGORIES].sort());
  });

  it('names every push type the database accepts', () => {
    const types = quoted('supabase/migrations/00532_partner_places_schema.sql', /CHECK \(type = ANY \(ARRAY\[([^\]]+)\]/);
    expect(Object.keys(labels.PUSH_TYPE_LABEL).sort()).toEqual(types.sort());
  });

  it('names every score event the database scores', () => {
    const sql = readFileSync(repo('supabase/migrations/00412_driver_profiles_kpis_runtime_fix.sql'), 'utf8');
    const events = [...sql.matchAll(/WHEN '([a-z0-9_]+)' THEN\s+v_delta/g)].map((m) => m[1]!);
    expect(events.length).toBeGreaterThan(5);
    for (const event of events) expect(labels.SCORE_EVENT_LABEL).toHaveProperty(event);
  });

  it('says every reason send-campaign can leave when it stops a campaign for its code', () => {
    const statuses = quoted('supabase/functions/_shared/campaign-code.ts', /type CampaignCodeStatus = ([^;]+);/).filter((s) => s !== 'active');
    expect(statuses).toHaveLength(6);
    expect(Object.keys(labels.CAMPAIGN_CODE_LABEL).sort()).toEqual([...statuses].sort());
    const written = [...readFileSync(repo('supabase/functions/send-campaign/index.ts'), 'utf8').matchAll(/return 'promo_([a-z]+)'/g)].map((m) => m[1]!);
    expect(written.sort()).toEqual(['missing', 'unreadable']);
    expect(Object.keys(labels.CAMPAIGN_ERROR_LABEL).sort())
      .toEqual(['interrupted', ...[...statuses, ...written].map((s) => `promo_${s}`)].sort());
  });

  it('names the province of a pickup by its ISO code', () => {
    expect(labels.pickupProvinceOptions(t).map((o) => o.value)).toEqual([
      'CU-01', 'CU-15', 'CU-03', 'CU-16', 'CU-04', 'CU-05', 'CU-06', 'CU-07', 'CU-08', 'CU-09', 'CU-10', 'CU-11', 'CU-12', 'CU-13',
      'CU-14', 'CU-99', 'unknown',
    ]);
    expect(labels.pickupProvinceLabel(t, 'CU-16')).toBe('Mayabeque');
    expect(labels.pickupProvinceLabel(t, 'unknown')).toBe('Desconocida (sin pedidos)');
    expect(labels.pickupProvinceLabel(t, 'CU-02')).toBe('Otro');
    expect(labels.pickupProvinceLabel(t, null)).toBe('—');
    // In a list of rides the same options, but «unknown» is a pickup outside the 16 provinces.
    expect(labels.rideProvinceOptions(t).map((o) => o.value)).toEqual(labels.pickupProvinceOptions(t).map((o) => o.value));
    expect(labels.rideProvinceOptions(t).at(-1)!.label).toBe('Sin provincia');
    expect(labels.rideProvinceLabel(t, 'CU-04')).toBe('Matanzas');
    expect(labels.rideProvinceLabel(t, undefined)).toBe('—');
  });

  it('covers the full TG-147 action and target catalog in all three languages', () => {
    const plan = readFileSync(repo('docs/superpowers/plans/2026-12-15-tg147-panel-audit.md'), 'utf8');
    const rows = [...plan.matchAll(/^\| \x60(\w+)\x60 \| [^|]+\| [^|]+\| [^|]+\| \x60(\w+)\x60 \|/gm)];
    expect(rows).toHaveLength(88);
    for (const [index, map] of [[1, labels.AUDIT_ACTION_LABEL], [2, labels.AUDIT_TARGET_LABEL]] as const) {
      const catalog = [...new Set(rows.map(row => row[index]!))];
      for (const code of catalog) {
        const entry = (map as Record<string, labels.LabelEntry>)[code];
        expect(entry, code).toBeDefined();
        for (const locale of [es, en, pt]) expect(lookup(locale, entry!.key)).toMatch(/\S/);
      }
    }
    expect(labels.AUDIT_TARGET_LABEL.vehicle.fallback).toBe('Vehículo');
  });

  it('names the audit actions the audit page showed as codes', () => {
    expect(labels.labelFor(t, labels.AUDIT_ACTION_LABEL, 'update_platform_config')).toBe('Cambió ajuste de plataforma');
    // 00813 writes these three when a feature flag changes.
    expect(labels.labelFor(t, labels.AUDIT_ACTION_LABEL, 'insert_feature_flag')).toBe('Agregó un interruptor');
    expect(labels.labelFor(t, labels.AUDIT_ACTION_LABEL, 'update_feature_flag')).toBe('Cambió un interruptor');
    expect(labels.labelFor(t, labels.AUDIT_ACTION_LABEL, 'delete_feature_flag')).toBe('Eliminó un interruptor');
    expect(labels.labelFor(t, labels.AUDIT_TARGET_LABEL, 'feature_flag')).toBe('Interruptor de función');
    expect(labels.labelFor(t, labels.AUDIT_ACTION_LABEL, 'support_assign_ride')).toBe('Asignó viaje a un conductor');
    expect(labels.labelFor(t, labels.AUDIT_TARGET_LABEL, 'platform_config')).toBe('Ajuste de plataforma');
    expect(labels.labelFor(t, labels.AUDIT_ACTION_LABEL, 'review_driver_cancellation')).toBe('Revisó cancelación de conductor');
    expect(labels.labelFor(t, labels.AUDIT_TARGET_LABEL, 'driver_cancellation')).toBe('Cancelación de conductor');
  });
});

describe('statuses and ride types', () => {
  it('a status outside the registry reads "Otro"', () => {
    expect(getStatusLabel('ride', 'completed', t)).toBe('Completado');
    expect(getStatusLabel('driver', 'approved', t)).toBe('Aprobado');
    expect(getStatusLabel('driver', 'under_review', t)).toBe('En revisión');
    expect(getStatusLabel('ride', 'some_future_code', t)).toBe('Otro');
    expect(getStatusLabel('ride', 'some_future_code')).toBe('Otro');
  });

  it('names the vehicle of a ride and of a shipment', () => {
    expect(rideTypeLabel(t, 'moto_standard')).toBe('Moto');
    expect(rideTypeLabel(t, 'auto_confort', 'cargo')).toBe('Envío · Confort');
    expect(rideTypeLabel(t, 'some_future_code')).toBe('Otro');
    expect(rideTypeLabel(t, null)).toBe('—');
  });
});

describe('places', () => {
  it('names all the provinces and municipalities', () => {
    for (const { value, label } of CUBA_PROVINCES) expect(labels.provinceLabel(t, value)).toBe(label);
    for (const { value, label } of Object.values(CUBA_MUNICIPALITIES).flat()) {
      expect(labels.municipalityLabel(t, value)).toBe(label);
    }
  });

  it('keeps a name somebody typed and never prints an unknown slug', () => {
    expect(labels.municipalityLabel(t, 'Centro Habana')).toBe('Centro Habana');
    expect(labels.municipalityLabel(t, 'some_future_code')).toBe('Otro');
    expect(labels.provinceLabel(t, null)).toBe('—');
  });

  it('a form shows the name of a stored slug and leaves typed text alone', () => {
    expect(labels.geoInputValue('province', 'la_habana')).toBe('La Habana');
    expect(labels.geoInputValue('municipality', 'Ved')).toBe('Ved');
    expect(labels.geoInputValue('municipality', null)).toBe('');
  });
});

describe('fraud details and weather', () => {
  it('turns the details of an alert into words', () => {
    expect(labels.fraudDetailText(t, { total_rides: 20, cancellation_count: 12, cancellation_rate: 60 })).toBe(
      'Viajes: 20 · Cancelaciones: 12 · Porcentaje de cancelación: 60%',
    );
    expect(labels.fraudDetailText(t, { some_future_code: 1 })).toBe('Otro');
    expect(labels.fraudDetailText(t, null)).toBe('—');
  });

  it('says the weather in Spanish', () => {
    expect(labels.weatherLabel(t, 'clear', 'few clouds')).toBe('Pocas nubes');
    expect(labels.weatherLabel(t, 'clear', 'Partly Cloudy ')).toBe('Parcialmente nublado');
    expect(labels.weatherLabel(t, 'clear', 'something new')).toBe('Sin lluvia');
    expect(labels.weatherLabel(t, 'rain', 'moderate rain')).toBe('Lluvia');
    // A cold front matters more than the clouds that come with it.
    expect(labels.weatherLabel(t, 'cold', 'few clouds')).toBe('Frío extremo');
  });
});

describe('platform settings', () => {
  it('every known setting has a title and help text in es, en and pt', () => {
    const page = readFileSync(repo('apps/admin/src/app/settings/platform-config/page.tsx'), 'utf8');
    const helpKeys = [...page.matchAll(/helpKey: '(platform_config\.[a-z0-9_]+_help)'/g)].map((m) => m[1]!);
    expect(helpKeys.length).toBeGreaterThan(50);
    for (const [language, locale] of Object.entries({ es, en, pt })) {
      for (const helpKey of helpKeys) {
        const titleKey = helpKey.slice(0, -'_help'.length);
        const fallback = titleKey.split('.')[1]!.replaceAll('_', ' ');
        expect(lookup(locale, titleKey), `${language} ${titleKey}`).toEqual(expect.stringMatching(/^(?!.*[_—])\S.*$/));
        expect(lookup(locale, titleKey), `${language} ${titleKey}`).not.toBe(fallback);
        expect(lookup(locale, helpKey), `${language} ${helpKey}`).toEqual(expect.stringMatching(/\S/));
      }
    }
  });
});
