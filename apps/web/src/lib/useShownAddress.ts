import { useMemo } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { shownAddress, shownName } from '@tricigo/utils';

/**
 * TG-105: the text of an address, or of the name of a place, for the rider to
 * read. Every address on a screen goes through this, whatever it comes from: it
 * may be kept as a raw coordinate or have a Plus code. Never send the result.
 */
export function useShownAddress() {
  const { t } = useTranslation();
  const noAddress = t('common:location.no_address', { defaultValue: 'Punto en el mapa' });
  return useMemo(() => ({
    shownAddress: (text: string | null | undefined) => shownAddress(text, noAddress),
    shownName: (name: string | null | undefined) => shownName(name, noAddress),
  }), [noAddress]);
}
