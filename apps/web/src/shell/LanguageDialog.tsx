'use client';

import { LOCALES, type LocaleCode } from '@gk/i18n';
import { Dialog, Icon, cn } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { usePrefs } from '@/state/prefs';

/** Path of the current page in another language (query and fragment are kept). */
export function pathForLocale(next: LocaleCode, current: LocaleCode): string {
  const { pathname, search, hash } = window.location;
  const prefix = `/${current}`;
  const rest = pathname === prefix ? '/' : pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : '/';
  return `/${next}${rest}${search}${hash}`;
}

/** Remember the choice and open the same page in the chosen language. */
export function switchLocale(next: LocaleCode, current: LocaleCode): void {
  usePrefs.getState().update({ locale: next });
  if (next !== current) window.location.assign(pathForLocale(next, current));
}

export function LanguageDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const current = useLocale();
  return (
    <Dialog open={open} onClose={onClose} title={t('settings.language')} closeLabel={t('common.close')} variant="sheet" size="sm" testId="language-dialog">
      <p className="mb-3 text-sm text-muted">{t('settings.languageAuto')}</p>
      <ul className="flex flex-col gap-1.5" role="list">
        {LOCALES.map((locale) => {
          const active = locale.code === current;
          return (
            <li key={locale.code}>
              <button
                type="button"
                lang={locale.code}
                dir={locale.dir}
                aria-current={active ? 'true' : undefined}
                data-autofocus={active ? '' : undefined}
                data-testid={`language-option-${locale.code}`}
                onClick={() => {
                  switchLocale(locale.code, current);
                  onClose();
                }}
                className={cn(
                  'gk-focusable flex min-h-12 w-full items-center justify-between gap-3 rounded-skin-md border px-4 text-start text-lg font-semibold',
                  active ? 'border-primary-text bg-surface-alt text-primary-text' : 'border-line hover:bg-surface-alt',
                )}
              >
                <span>{locale.name}</span>
                {active ? <Icon name="check" /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
