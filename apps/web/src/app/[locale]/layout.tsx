import '@gk/ui/styles/globals.css';
import '../touch.css';
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { LOCALE_CODES, createTranslator, getLocaleInfo, isLocaleCode } from '@gk/i18n';
import { getMessages } from '@gk/i18n/messages';
import { DEFAULT_SKIN_ID, getSkin, skinsToCss } from '@gk/themes';
import { API_BASE } from '@/lib/env';
import { buildBootScript } from '@/shell/boot-script';
import { Providers } from '@/shell/Providers';

type Params = Promise<{ locale: string }>;

// One static page tree per UI language (see packages/i18n/src/locales.ts).
export const dynamicParams = false;
export function generateStaticParams() {
  return LOCALE_CODES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = createTranslator(locale, getMessages(locale));
  return {
    title: { default: t('app.name'), template: `%s · ${t('app.name')}` },
    description: t('app.description'),
    applicationName: t('app.name'),
    // The install name follows the language of the page: Korean installs as 노래방, the rest as Noraebang.
    manifest: locale === 'ko' ? '/manifest.ko.webmanifest' : '/manifest.webmanifest',
    icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }], apple: [{ url: '/icon-180.png', sizes: '180x180' }] },
    alternates: { languages: Object.fromEntries(LOCALE_CODES.map((code) => [code, `/${code}/`])) },
    formatDetection: { telephone: false },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: getSkin(DEFAULT_SKIN_ID).tokens.colors.canvas,
};

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Params }) {
  const { locale } = await params;
  if (!isLocaleCode(locale)) notFound();
  const info = getLocaleInfo(locale);
  const messages = getMessages(locale);

  return (
    <html lang={info.code} dir={info.dir} data-skin={DEFAULT_SKIN_ID} translate="no" className="notranslate" suppressHydrationWarning>
      <head>
        {/* The app brings its own languages. A browser translating the page rewrites text the app
            then tries to update, which crashes the screen ("insertBefore … not a child"). */}
        <meta name="google" content="notranslate" />
        {/* All skins as CSS custom properties; the boot script picks the saved one before first paint. */}
        <style id="gk-skins" dangerouslySetInnerHTML={{ __html: skinsToCss() }} />
        <script dangerouslySetInnerHTML={{ __html: buildBootScript({ unsupportedMessage: messages['app.unsupported']!, apiBase: API_BASE }) }} />
      </head>
      <body>
        <noscript>
          <p style={{ padding: 16 }}>{messages['app.noscript']}</p>
        </noscript>
        <Providers locale={locale} dir={info.dir} messages={messages}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
