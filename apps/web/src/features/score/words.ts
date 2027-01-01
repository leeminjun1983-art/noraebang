import type { SingingScore } from '@gk/microphone';
import type { MessageKey } from '@gk/i18n';
import { useLocale, useT } from '@/i18n/I18nProvider';

/** The measured parts, in the order of their weight. Agreement with the music is listed only when it was heard. */
export function scoreParts(score: SingingScore): { key: MessageKey; value: number }[] {
  return [
    ...(score.withMusic === null ? [] : [{ key: 'score.part.music' as const, value: score.withMusic }]),
    { key: 'score.part.pitch', value: score.pitch },
    { key: 'score.part.steady', value: score.steady },
    { key: 'score.part.amount', value: score.amount },
  ];
}

/** What else was heard: no points, just worth knowing. */
export function useScoreRecords(): (score: SingingScore) => { label: string; value: string }[] {
  const t = useT();
  const locale = useLocale();
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 1 });
  return (score) => [
    { label: t('score.longest'), value: t('score.longest.value', { seconds: number(score.longestSec) }) },
    { label: t('score.vibrato'), value: score.vibratos > 0 ? t('score.vibrato.value', { count: score.vibratos }) : t('score.vibrato.none') },
    { label: t('score.range'), value: t('score.range.value', { count: number((score.range[1] - score.range[0]) / 12) }) },
  ];
}
