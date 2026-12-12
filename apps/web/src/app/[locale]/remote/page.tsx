import type { Metadata } from 'next';
import { createTranslator } from '@gk/i18n';
import { getMessages } from '@gk/i18n/messages';
import { RemoteScreen } from '@/features/room/RemoteScreen';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // A page people reach through an invitation: nothing for a search engine to list.
  return { title: createTranslator(locale, getMessages(locale))('remote.title'), robots: { index: false, follow: false } };
}

/** M07 — the phone remote: join a room with its QR code or code, then search, reserve and control. */
export default function RemotePage() {
  return <RemoteScreen />;
}
