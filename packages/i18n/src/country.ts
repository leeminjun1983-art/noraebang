import { parseLanguageTag } from './detect';
import { LOCALES, type LocaleInfo } from './locales';

/**
 * Countries offered in the "search country" picker.
 * This is the set of regions the YouTube Data API accepts as `regionCode`, plus CN
 * (keyword profile only — never sent as regionCode).
 */
export const YOUTUBE_REGION_CODES: readonly string[] = [
  'AE', 'AR', 'AT', 'AU', 'AZ', 'BA', 'BD', 'BE', 'BG', 'BH', 'BO', 'BR', 'BY', 'CA', 'CH', 'CL', 'CO', 'CR',
  'CY', 'CZ', 'DE', 'DK', 'DO', 'DZ', 'EC', 'EE', 'EG', 'ES', 'FI', 'FR', 'GB', 'GE', 'GH', 'GR', 'GT', 'HK',
  'HN', 'HR', 'HU', 'ID', 'IE', 'IL', 'IN', 'IQ', 'IS', 'IT', 'JM', 'JO', 'JP', 'KE', 'KH', 'KR', 'KW', 'KZ',
  'LA', 'LB', 'LI', 'LK', 'LT', 'LU', 'LV', 'LY', 'MA', 'MD', 'ME', 'MK', 'MT', 'MX', 'MY', 'NG', 'NI', 'NL',
  'NO', 'NP', 'NZ', 'OM', 'PA', 'PE', 'PG', 'PH', 'PK', 'PL', 'PR', 'PT', 'PY', 'QA', 'RO', 'RS', 'RU', 'SA',
  'SE', 'SG', 'SI', 'SK', 'SN', 'SV', 'TH', 'TN', 'TR', 'TW', 'TZ', 'UA', 'UG', 'US', 'UY', 'VE', 'VN', 'YE',
  'ZA', 'ZW',
];
export const SELECTABLE_COUNTRIES: readonly string[] = [...YOUTUBE_REGION_CODES, 'CN'].sort();

export function isSelectableCountry(code: unknown): code is string {
  return typeof code === 'string' && SELECTABLE_COUNTRIES.includes(code);
}

/** IANA time zone → country, for the most common zones. Unknown zones fall through to other signals. */
const TIME_ZONE_COUNTRY: Record<string, string> = {
  'Asia/Seoul': 'KR', 'Asia/Tokyo': 'JP', 'Asia/Shanghai': 'CN', 'Asia/Chongqing': 'CN', 'Asia/Urumqi': 'CN',
  'Asia/Hong_Kong': 'HK', 'Asia/Taipei': 'TW', 'Asia/Singapore': 'SG', 'Asia/Bangkok': 'TH',
  'Asia/Ho_Chi_Minh': 'VN', 'Asia/Saigon': 'VN', 'Asia/Jakarta': 'ID', 'Asia/Makassar': 'ID', 'Asia/Jayapura': 'ID',
  'Asia/Manila': 'PH', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA',
  'Asia/Jerusalem': 'IL', 'Asia/Karachi': 'PK', 'Asia/Dhaka': 'BD', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Kathmandu': 'NP',
  'Asia/Colombo': 'LK', 'Asia/Phnom_Penh': 'KH', 'Asia/Vientiane': 'LA', 'Asia/Baghdad': 'IQ', 'Asia/Kuwait': 'KW',
  'Asia/Qatar': 'QA', 'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM', 'Asia/Amman': 'JO', 'Asia/Beirut': 'LB',
  'Asia/Almaty': 'KZ', 'Asia/Tbilisi': 'GE', 'Asia/Baku': 'AZ',
  'Europe/London': 'GB', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES', 'Europe/Rome': 'IT',
  'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Vienna': 'AT', 'Europe/Zurich': 'CH',
  'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI',
  'Europe/Warsaw': 'PL', 'Europe/Prague': 'CZ', 'Europe/Budapest': 'HU', 'Europe/Athens': 'GR',
  'Europe/Istanbul': 'TR', 'Europe/Moscow': 'RU', 'Europe/Kiev': 'UA', 'Europe/Kyiv': 'UA', 'Europe/Lisbon': 'PT',
  'Europe/Dublin': 'IE', 'Europe/Bucharest': 'RO', 'Europe/Sofia': 'BG', 'Europe/Belgrade': 'RS',
  'Europe/Zagreb': 'HR', 'Europe/Bratislava': 'SK', 'Europe/Ljubljana': 'SI', 'Europe/Vilnius': 'LT',
  'Europe/Riga': 'LV', 'Europe/Tallinn': 'EE', 'Europe/Minsk': 'BY', 'Europe/Luxembourg': 'LU',
  'Atlantic/Reykjavik': 'IS',
  'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US',
  'America/Phoenix': 'US', 'America/Anchorage': 'US', 'America/Detroit': 'US', 'Pacific/Honolulu': 'US',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Edmonton': 'CA', 'America/Winnipeg': 'CA',
  'America/Halifax': 'CA', 'America/Montreal': 'CA',
  'America/Mexico_City': 'MX', 'America/Tijuana': 'MX', 'America/Monterrey': 'MX', 'America/Sao_Paulo': 'BR',
  'America/Bahia': 'BR', 'America/Fortaleza': 'BR', 'America/Manaus': 'BR', 'America/Buenos_Aires': 'AR',
  'America/Bogota': 'CO', 'America/Lima': 'PE', 'America/Santiago': 'CL', 'America/Caracas': 'VE',
  'America/Guayaquil': 'EC', 'America/La_Paz': 'BO', 'America/Montevideo': 'UY', 'America/Asuncion': 'PY',
  'America/Panama': 'PA', 'America/Costa_Rica': 'CR', 'America/Guatemala': 'GT', 'America/Santo_Domingo': 'DO',
  'America/Puerto_Rico': 'PR', 'America/Jamaica': 'JM',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU',
  'Australia/Adelaide': 'AU', 'Pacific/Auckland': 'NZ',
  'Africa/Cairo': 'EG', 'Africa/Johannesburg': 'ZA', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE',
  'Africa/Casablanca': 'MA', 'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN', 'Africa/Accra': 'GH',
  'Africa/Dakar': 'SN', 'Africa/Dar_es_Salaam': 'TZ', 'Africa/Kampala': 'UG',
};

export function countryFromTimeZone(timeZone: string | null | undefined): string | null {
  if (!timeZone) return null;
  const direct = TIME_ZONE_COUNTRY[timeZone];
  if (direct) return direct;
  if (timeZone.startsWith('America/Argentina/')) return 'AR';
  if (timeZone.startsWith('Australia/')) return 'AU';
  if (timeZone.startsWith('America/Indiana/') || timeZone.startsWith('America/Kentucky/')) return 'US';
  return null;
}

export type CountrySource = 'server' | 'timezone' | 'language' | 'locale-default' | 'none';

export interface CountryGuessInput {
  /** Country reported by a CDN / reverse proxy geo header, if any. */
  serverHint?: string | null;
  /** Result of Intl.DateTimeFormat().resolvedOptions().timeZone. */
  timeZone?: string | null;
  /** navigator.languages or parsed Accept-Language. */
  languages?: readonly string[] | null;
  /** Active UI locale (used only as the last resort). */
  locale?: string | null;
}

/**
 * Estimate the user's country. The estimate is an auxiliary signal used only to prioritize
 * search results (work order §3.1); it never restricts what can be searched and the user can override it.
 */
export function guessCountry(input: CountryGuessInput): { country: string | null; source: CountrySource } {
  const hint = input.serverHint?.trim().toUpperCase();
  // CDNs use XX / T1 for "unknown" / Tor.
  if (hint && /^[A-Z]{2}$/.test(hint) && hint !== 'XX' && hint !== 'T1') return { country: hint, source: 'server' };

  const fromZone = countryFromTimeZone(input.timeZone);
  if (fromZone) return { country: fromZone, source: 'timezone' };

  for (const tag of input.languages ?? []) {
    const region = parseLanguageTag(tag)?.region;
    if (region && /^[A-Z]{2}$/.test(region)) return { country: region, source: 'language' };
  }

  const known: LocaleInfo | undefined = LOCALES.find((l) => l.code === input.locale);
  const fallback = known?.defaultCountry ?? null;
  if (fallback) return { country: fallback, source: 'locale-default' };
  return { country: null, source: 'none' };
}

/** Localized country name using the platform's Intl data (no name tables shipped). */
export function countryDisplayName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale, 'en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
