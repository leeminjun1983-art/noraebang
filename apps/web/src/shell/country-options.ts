'use client';

import { useMemo } from 'react';
import { SELECTABLE_COUNTRIES, countryDisplayName } from '@gk/i18n';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useSearchCountry } from '@/state/config';

/** Value of the "Automatic" entry in a search-country list. */
export const AUTO_COUNTRY = '';

/**
 * Options of a "search country" list: "Automatic" (with the current estimate) followed by every
 * selectable country, named and sorted in the UI language.
 */
export function useCountryOptions(): Array<{ value: string; label: string }> {
  const t = useT();
  const locale = useLocale();
  const { estimate } = useSearchCountry(locale);
  return useMemo(() => {
    const collator = new Intl.Collator(locale);
    const list = SELECTABLE_COUNTRIES.map((code) => ({ value: code, label: countryDisplayName(code, locale) })).sort((a, b) => collator.compare(a.label, b.label));
    const auto = estimate ? `${t('common.auto')} — ${t('settings.countryAuto', { country: countryDisplayName(estimate, locale) })}` : t('common.auto');
    return [{ value: AUTO_COUNTRY, label: auto }, ...list];
  }, [locale, estimate, t]);
}
