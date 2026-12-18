'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { INCOMPATIBILITY_REASON_LABELS, deliveryAmount, type DeliveryVehicleOption, type PackageSpecs } from '@tricigo/utils';
import type { PackageCategory, ServiceTypeSlug, VehicleType } from '@tricigo/types';

/** The vehicles a web delivery can go in (the picker shows the ones in `options`), with the slug it is priced at
 *  and the key of its name (web namespace) with its Spanish default. */
export const DELIVERY_VEHICLE_CHOICES: ReadonlyArray<{
  slug: ServiceTypeSlug;
  type: VehicleType;
  icon: string;
  labelKey: string;
  defaultLabel: string;
}> = [
  { slug: 'bicicleta_envio', type: 'bicicleta', icon: '/images/vehicles/bicicleta.png', labelKey: 'book.vehicle_bicicleta', defaultLabel: 'Bicicleta' },
  { slug: 'moto_standard', type: 'moto', icon: '/images/vehicles/moto.png', labelKey: 'book.vehicle_moto', defaultLabel: 'Moto' },
  { slug: 'triciclo_basico', type: 'triciclo', icon: '/images/vehicles/triciclo.png', labelKey: 'book.vehicle_triciclo', defaultLabel: 'Triciclo' },
  { slug: 'auto_standard', type: 'auto', icon: '/images/vehicles/auto.png', labelKey: 'book.vehicle_auto', defaultLabel: 'Auto' },
  { slug: 'auto_confort', type: 'confort', icon: '/images/vehicles/confort.png', labelKey: 'book.service_confort', defaultLabel: 'Confort' },
];

export type ReasonLang = 'es' | 'en' | 'pt';

export function reasonLang(language: string | undefined): ReasonLang {
  if (language?.startsWith('en')) return 'en';
  if (language?.startsWith('pt')) return 'pt';
  return 'es';
}

/** The package as the form describes it, parsed the way the booking payload
 *  parses it (deliveryAmount: weight as a decimal, measures as whole
 *  centimetres rounded up). Empty or non-positive fields are left out:
 *  dispatch only checks what is stated. */
export function packageSpecsFromForm(form: {
  estimated_weight_kg: string;
  package_length_cm: string;
  package_width_cm: string;
  package_height_cm: string;
  package_category: string;
}): PackageSpecs {
  return {
    weightKg: deliveryAmount(form.estimated_weight_kg, 'weight'),
    lengthCm: deliveryAmount(form.package_length_cm, 'measure'),
    widthCm: deliveryAmount(form.package_width_cm, 'measure'),
    heightCm: deliveryAmount(form.package_height_cm, 'measure'),
    category: (form.package_category || undefined) as PackageCategory | undefined,
  };
}

/** Why `option` cannot take the package, in the page language, or null. */
export function blockedReason(option: DeliveryVehicleOption | undefined, lang: ReasonLang): string | null {
  if (!option || option.compatibility.compatible) return null;
  return INCOMPATIBILITY_REASON_LABELS[option.compatibility.reason ?? '']?.[lang] ?? null;
}

interface Props {
  selected: ServiceTypeSlug;
  onSelect: (slug: ServiceTypeSlug) => void;
  /** From deliveryVehicleOptions: which vehicles can take the package. */
  options: DeliveryVehicleOption[];
  lang: ReasonLang;
  /** The price shown on each button, or null while there is none. */
  priceFor: (slug: ServiceTypeSlug) => string | null;
  /** Shown when no vehicle can take the package. */
  noVehicleFitsText: string;
}

/**
 * The vehicle buttons of a web delivery. A vehicle that cannot take the
 * package (get_cargo_vehicle_caps, TG-9 point 2) is disabled and the reason is
 * written under the buttons: dispatch would offer that delivery to nobody, and
 * the ride would search until the watchdog cancels it.
 */
export function DeliveryVehiclePicker({ selected, onSelect, options, lang, priceFor, noVehicleFitsText }: Props) {
  const { t } = useTranslation('web');
  const labelOf = (v: (typeof DELIVERY_VEHICLE_CHOICES)[number]) => t(v.labelKey, { defaultValue: v.defaultLabel });
  const choices = DELIVERY_VEHICLE_CHOICES.filter((v) => options.some((o) => o.type === v.type));
  const blocked = choices.flatMap((v) => {
    const reason = blockedReason(options.find((o) => o.type === v.type), lang);
    return reason ? [`${labelOf(v)}: ${reason.toLowerCase()}`] : [];
  });
  const note = blocked.length === 0
    ? null
    : blocked.length === choices.length ? noVehicleFitsText : blocked.join(' · ');

  return (
    <>
      <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
        {choices.map((v) => {
          const reason = blockedReason(options.find((o) => o.type === v.type), lang);
          const isSel = selected === v.slug;
          const price = priceFor(v.slug);
          return (
            <button key={v.slug} type="button"
              disabled={!!reason}
              aria-pressed={isSel}
              aria-label={reason ? `${labelOf(v)}: ${reason}` : undefined}
              title={reason ?? undefined}
              onClick={() => onSelect(v.slug)}
              style={{
                display: 'flex', alignItems: 'center', gap: '0.35rem',
                padding: '0.45rem 0.7rem', borderRadius: '0.6rem', fontSize: '0.75rem', fontWeight: 600,
                border: isSel ? '2px solid var(--primary)' : '1px solid var(--border)',
                background: isSel ? 'rgba(255,77,0,0.08)' : 'var(--bg-card)',
                color: isSel ? 'var(--primary-text)' : 'var(--text-secondary)',
                cursor: reason ? 'not-allowed' : 'pointer', opacity: reason ? 0.45 : 1, transition: 'all 0.15s',
              }}
            >
              <img src={v.icon} alt="" style={{ width: 22, height: 22, objectFit: 'contain' }} />
              {labelOf(v)}
              {price && <span style={{ fontSize: '0.65rem', opacity: 0.8 }}>{price}</span>}
            </button>
          );
        })}
      </div>
      {note && (
        <p role="status" style={{ margin: '0.35rem 0 0', fontSize: '0.7rem', color: 'var(--text-tertiary)' }}>{note}</p>
      )}
    </>
  );
}
