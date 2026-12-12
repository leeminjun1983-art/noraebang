import '@gk/ui/styles/globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DEFAULT_SKIN_ID, getSkin, skinsToCss } from '@gk/themes';
import { API_BASE } from '@/lib/env';
import { buildBootScript } from '@/shell/boot-script';

export const metadata: Metadata = {
  title: 'Global Karaoke',
  manifest: '/manifest.webmanifest',
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }] },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: getSkin(DEFAULT_SKIN_ID).tokens.colors.canvas,
};

/** Layout for the language-neutral entry points ("/" and "/j/"), which only redirect. */
export default function EntryLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-skin={DEFAULT_SKIN_ID} suppressHydrationWarning>
      <head>
        <style id="gk-skins" dangerouslySetInnerHTML={{ __html: skinsToCss() }} />
        <script dangerouslySetInnerHTML={{ __html: buildBootScript({ unsupportedMessage: 'The app could not start in this browser. Please update your browser or try another one.', apiBase: API_BASE }) }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
