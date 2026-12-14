import '@gk/ui/styles/globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DEFAULT_SKIN_ID, getSkin, skinsToCss } from '@gk/themes';

export const metadata: Metadata = {
  title: 'Noraebang Admin',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: getSkin(DEFAULT_SKIN_ID).tokens.colors.canvas,
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-skin={DEFAULT_SKIN_ID} translate="no" className="notranslate" suppressHydrationWarning>
      <head>
        {/* The app brings its own languages. A browser translating the page rewrites text the app
            then tries to update, which crashes the screen ("insertBefore … not a child"). */}
        <meta name="google" content="notranslate" />
        <style id="gk-skins" dangerouslySetInnerHTML={{ __html: skinsToCss() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
