'use client';

import { countryDisplayName } from '@gk/i18n';
import { Panel } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { AppHeader } from '@/shell/AppHeader';
import { useSearchCountry } from '@/state/config';

export function HomeScreen() {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  return (
    <div className="gk-app">
      <a href="#main" className="gk-skip-link">
        {t('a11y.skipToContent')}
      </a>
      <AppHeader />
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 p-4">
        <Panel testId="home-welcome" className="p-6">
          <h1 className="font-display text-3xl font-bold">{t('home.welcome')}</h1>
          <p className="mt-2 text-muted">{t('app.tagline')}</p>
          <p className="mt-4 text-sm text-muted" data-testid="search-country">
            {t('settings.country')}: {country ? countryDisplayName(country, locale) : t('common.auto')}
          </p>
        </Panel>
      </main>
    </div>
  );
}
