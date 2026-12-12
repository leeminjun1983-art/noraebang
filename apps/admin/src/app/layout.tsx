import '@gk/ui/styles/globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DEFAULT_SKIN_ID, getSkin, skinsToCss } from '@gk/themes';

export const metadata: Metadata = {
  title: 'Global Karaoke Admin',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: getSkin(DEFAULT_SKIN_ID).tokens.colors.canvas,
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-skin={DEFAULT_SKIN_ID} suppressHydrationWarning>
      <head>
        <style id="gk-skins" dangerouslySetInnerHTML={{ __html: skinsToCss() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
