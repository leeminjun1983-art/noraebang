import '@gk/ui/styles/globals.css';
import type { Metadata } from 'next';
import { LOCALES } from '@gk/i18n';
import { getMessages } from '@gk/i18n/messages';
import { DEFAULT_SKIN_ID, skinsToCss } from '@gk/themes';
import { API_BASE } from '@/lib/env';
import { buildBootScript } from '@/shell/boot-script';
import { NotFoundContent, type NotFoundTexts } from '@/shell/NotFoundContent';

export const metadata: Metadata = { title: '404', robots: { index: false } };

/** One 404 page for every unknown address (exported as 404.html). */
export default function GlobalNotFound() {
  const texts: Record<string, NotFoundTexts> = {};
  for (const locale of LOCALES) {
    const messages = getMessages(locale.code);
    texts[locale.code] = { title: messages['notFound.title']!, body: messages['notFound.body']!, home: messages['notFound.home']!, dir: locale.dir };
  }
  return (
    <html lang="en" data-skin={DEFAULT_SKIN_ID} translate="no" className="notranslate" suppressHydrationWarning>
      <head>
        {/* The app brings its own languages. A browser translating the page rewrites text the app
            then tries to update, which crashes the screen ("insertBefore … not a child"). */}
        <meta name="google" content="notranslate" />
        <style id="gk-skins" dangerouslySetInnerHTML={{ __html: skinsToCss() }} />
        <script dangerouslySetInnerHTML={{ __html: buildBootScript({ unsupportedMessage: 'The app could not start in this browser. Please update your browser or try another one.', apiBase: API_BASE }) }} />
      </head>
      <body>
        <NotFoundContent texts={texts} />
      </body>
    </html>
  );
}
