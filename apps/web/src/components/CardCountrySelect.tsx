'use client';

import { type Ref, type SelectHTMLAttributes, useEffect, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';
import { useTranslation, useWebLanguage } from '@tricigo/i18n/web';
import { cardCountries, commonCardCountries, useCardCountry } from '@tricigo/utils/cardCountry';

/**
 * "País de la tarjeta" (TG-491): the select alone, for a form that draws its own label and error.
 * It always has a background: under a transparent one the browser picks the color of the open list,
 * and it can be white under the light text of the dark theme.
 */
export function CardCountrySelect({ value, onChange, style, ref, ...select }: {
  value: string | null;
  onChange: (code: string) => void;
  ref?: Ref<HTMLSelectElement>;
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'children'>) {
  const { t } = useTranslation('common');
  const language = useWebLanguage();
  return (
    <select
      autoComplete="billing country"
      {...select}
      ref={ref}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      style={{ ...style, background: 'var(--bg-card)', color: 'var(--text-primary)' }}
    >
      <option value="" disabled>{t('wallet.card_country_choose')}</option>
      <optgroup label={t('wallet.card_country_common')}>
        {commonCardCountries(language).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
      </optgroup>
      <optgroup label={t('wallet.card_country_all')}>
        {cardCountries(language).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
      </optgroup>
    </select>
  );
}

/**
 * The country of the card of the account signed in. It starts with the one of the phone in its
 * session, which the person sees and can change; null while there is none, and then it is asked.
 */
export function useAccountCardCountry(userId: string | null) {
  const [phone, setPhone] = useState<{ userId: string; phone: string } | null>(null);
  useEffect(() => {
    let alive = true;
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      const user = session?.user;
      // GoTrue keeps it without its "+".
      if (alive && user?.phone) setPhone({ userId: user.id, phone: `+${user.phone.replace(/\D/g, '')}` });
    }, () => { /* No session to read: it is asked. */ });
    return () => { alive = false; };
  }, [userId]);
  return useCardCountry(userId, phone && phone.userId === userId ? phone.phone : null);
}
