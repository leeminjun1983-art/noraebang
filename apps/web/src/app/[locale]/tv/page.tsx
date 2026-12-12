import type { Metadata } from 'next';
import { createTranslator } from '@gk/i18n';
import { getMessages } from '@gk/i18n/messages';
import { TvScreen } from '@/features/tv/TvScreen';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: createTranslator(locale, getMessages(locale))('tv.title') };
}

/** M07 — the big screen of a room: video, lyrics, QR code and the next songs. */
export default function TvPage() {
  return <TvScreen />;
}
