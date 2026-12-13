import type { Metadata } from 'next';
import { createTranslator } from '@gk/i18n';
import { getMessages } from '@gk/i18n/messages';
import { CarScreen } from '@/features/car/CarScreen';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: createTranslator(locale, getMessages(locale))('car.title') };
}

/** M10 — car mode: a large-button screen for passengers, behind a safety notice. */
export default function CarPage() {
  return <CarScreen />;
}
