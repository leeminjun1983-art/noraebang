'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ADAPTER_IDS,
  ADAPTERS,
  convertibleTargets,
  TARGET_SCRIPTS,
  type AdapterId,
  type ConvertResult,
  type LimitId,
  type PairSupport,
  type SupportLevel,
  type TargetScript,
} from '@gk/pronunciation';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, EmptyState, Notice, Panel, Segmented, Spinner, Switch } from '@gk/ui';
import { ConfirmButton, SelectInput, TextInput } from '@/components/fields';
import { Facts, Group, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { Board } from '@/components/Board';
import { SettingCard } from '@/components/SettingCard';
import { adminApi } from '@/lib/api';
import { formatDateTime, useAdminLang, useTx, type Tx } from '@/lib/tx';
import { languageName, songName, type LyricsOverview, type LyricsSummary } from './Lyrics';

/** Same shapes as the server's pronunciation service (apps/server/src/services/pronunciation.ts). */
interface PronunciationStatus {
  adapters: Array<{ id: AdapterId; source: string; target: TargetScript; level: string; method: string; enabled: boolean }>;
  dictionaries: { japanese: boolean; english: boolean; chinese: boolean };
  storedConversions: number;
  wordCorrections: number;
  lineCorrections: number;
  pendingSuggestions: number;
}

interface OverrideRecord {
  id: number;
  scope: 'word' | 'line';
  language: string;
  target: TargetScript;
  lyricsId: string;
  source: string;
  replacement: string;
  note: string;
  updatedAt: string;
}

type SuggestionStatus = 'pending' | 'accepted' | 'rejected';

interface SuggestionRecord {
  id: number;
  lyricsId: string;
  lineIndex: number;
  target: TargetScript;
  original: string;
  shown: string;
  suggestion: string;
  status: SuggestionStatus;
  createdAt: string;
  reviewedAt: string | null;
}

interface SongLines {
  lyricsId: string;
  target: TargetScript;
  support: PairSupport;
  lines: Array<{ index: number; original: string; shown: string; corrected: boolean }>;
}

type SourceLanguage = (typeof ADAPTERS)[AdapterId]['source'];

const SCRIPT_LABELS: Record<TargetScript, [string, string]> = {
  hangul: ['한글', 'Hangul'],
  latin: ['로마자 (ABC)', 'Latin letters (ABC)'],
  katakana: ['가타카나', 'Katakana'],
};

const SOURCE_LABELS: Record<SourceLanguage, [string, string]> = {
  ja: ['일본어', 'Japanese'],
  ko: ['한국어', 'Korean'],
  en: ['영어', 'English'],
  zh: ['중국어', 'Chinese'],
};

const LEVEL_LABELS: Record<SupportLevel, [string, string]> = {
  supported: ['지원', 'Supported'],
  limited: ['제한 지원', 'Limited'],
  unsupported: ['미지원', 'Not supported'],
  same: ['원문과 같은 문자', 'Same script'],
};
const LEVEL_TONE: Record<SupportLevel, 'success' | 'warning' | 'neutral'> = { supported: 'success', limited: 'warning', unsupported: 'neutral', same: 'neutral' };

const METHOD_LABELS: Record<PairSupport['method'], [string, string]> = {
  dictionary: ['발음 사전 기반', 'Pronunciation dictionary'],
  rules: ['소리 규칙 기반', 'Sound rules'],
  none: ['변환 없음', 'No conversion'],
};

/** The same notes singers can read under the lyrics. */
const LIMIT_LABELS: Record<LimitId, [string, string]> = {
  'ja-kanji-readings': ['한자 읽기는 사전에서 가져옵니다. 이름, 드문 낱말, 작사가가 정한 특별한 읽기는 틀릴 수 있습니다.', 'Kanji readings come from a dictionary. Names, rare words and readings chosen by the songwriter can be wrong.'],
  'ja-hangul-sounds': ['한글로는 일본어의 일부 소리 구분(낱말 첫머리의 탁음, つ, ざ행)을 적을 수 없습니다.', 'Hangul cannot show some Japanese distinctions (voiced sounds at the start of a word, つ, the ざ row).'],
  'ko-word-dependent': ['낱말에 따라 달라지는 일부 발음 변화는 반영되지 않습니다.', 'Some sound changes that depend on the particular word are not applied.'],
  'ko-katakana-sounds': ['가타카나에는 ㅓ·ㅡ와 대부분의 받침을 적을 글자가 없어, 서로 다른 소리가 같게 적힙니다.', 'Katakana has no letters for ㅓ, ㅡ and most final consonants, so different sounds are written the same way.'],
  'en-unknown-words': ['발음 사전에 없는 낱말은 철자를 보고 추정합니다.', 'Words missing from the pronouncing dictionary are guessed from their spelling.'],
  'en-two-readings': ['발음이 두 가지인 낱말(read, live, wind 등)은 더 흔한 쪽으로 적습니다.', 'Words with two pronunciations (read, live, wind) get the more common one.'],
  'en-hangul-sounds': ['한글은 f/p, v/b, r/l, th/s, z/j를 구분해 적지 못합니다.', 'Hangul writes f/p, v/b, r/l, th/s and z/j with the same letters.'],
  'zh-readings': ['여러 가지로 읽히는 한자는 사전이 고르며 틀릴 수 있습니다(번체자에서 더 자주).', 'Characters with several readings are chosen by a dictionary and can be wrong, more often in traditional characters.'],
};

const pairName = (id: AdapterId, tx: Tx) => `${tx(...SOURCE_LABELS[ADAPTERS[id].source])} → ${tx(...SCRIPT_LABELS[ADAPTERS[id].target])}`;
const scriptOptions = (tx: Tx, scripts: readonly TargetScript[] = TARGET_SCRIPTS) => scripts.map((script) => ({ value: script, label: tx(...SCRIPT_LABELS[script]) }));
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Refusals are explained by the server in English; field problems are listed one by one. */
function refusal(cause: unknown): string {
  if (isAppError(cause) && cause.code === 'VALIDATION_FAILED' && Array.isArray(cause.details)) {
    const issues = (cause.details as Array<{ path?: string; message?: string }>).map((issue) => `${issue.path ?? ''}: ${issue.message ?? ''}`).join(' · ');
    if (issues) return issues;
  }
  return message(cause);
}

// ---- status -----------------------------------------------------------------------------------

function StatusPanel({ status, reload }: { status: PronunciationStatus; reload: () => Promise<void> }) {
  const tx = useTx();
  const [cleared, setCleared] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearCache = async () => {
    setBusy(true);
    setFailure(null);
    try {
      setCleared((await adminApi<{ removed: number }>('/pronunciation/cache/clear', { method: 'POST', body: {} })).removed);
    } catch (cause) {
      setFailure(message(cause));
    } finally {
      setBusy(false);
    }
    await reload();
  };

  const loaded = (ready: boolean) => (ready ? tx('메모리에 올라와 있음', 'Loaded') : tx('아직 안 씀 (처음 쓸 때 불러옴)', 'Not used yet (loads on first use)'));

  return (
    <Panel
      title={tx('변환기 상태', 'Converters')}
      testId="pron-status"
      actions={
        <Button variant="ghost" icon="restart" onClick={() => void reload()} data-testid="pron-status-reload">
          {tx('새로고침', 'Refresh')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <Notice tone="info" quiet testId="pron-status-disclaimer">
          {tx(
            '발음 가사는 번역이 아니라, 노래의 소리를 사용자가 읽을 수 있는 문자로 옮겨 적은 읽기 보조입니다. 자동 변환이므로 정확성을 보장하지 않으며 사용자 화면에도 그렇게 안내됩니다. 아래 6개 언어 쌍 외에는 원문만 보여 주고 "미지원"으로 안내합니다.',
            'Pronunciation lyrics are not a translation: the sounds of the song are written in a script the singer can read. The conversion is automatic and its accuracy is not guaranteed — the app says so too. Apart from the six pairs below, the original lyrics are shown with a "not supported" notice.',
          )}
        </Notice>
        <ul className="grid gap-2 md:grid-cols-2">
          {status.adapters.map((adapter) => (
            <li key={adapter.id} className="flex flex-wrap items-center justify-between gap-2 rounded-skin-md border border-line p-3" data-testid="pron-adapter" data-id={adapter.id} data-enabled={adapter.enabled}>
              <span className="font-semibold">{pairName(adapter.id, tx)}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                <Badge tone={LEVEL_TONE[ADAPTERS[adapter.id].level]}>{tx(...LEVEL_LABELS[ADAPTERS[adapter.id].level])}</Badge>
                <Badge>{tx(...METHOD_LABELS[ADAPTERS[adapter.id].method])}</Badge>
                {adapter.enabled ? <Badge tone="success">{tx('제공 중', 'Offered')}</Badge> : <Badge tone="danger">{tx('꺼짐', 'Switched off')}</Badge>}
              </span>
            </li>
          ))}
        </ul>
        <Facts
          items={[
            { label: tx('일본어 사전', 'Japanese dictionary'), value: loaded(status.dictionaries.japanese), testId: 'pron-dictionary-japanese' },
            { label: tx('영어 발음 사전', 'English pronouncing dictionary'), value: loaded(status.dictionaries.english), testId: 'pron-dictionary-english' },
            { label: tx('중국어 사전', 'Chinese dictionary'), value: loaded(status.dictionaries.chinese), testId: 'pron-dictionary-chinese' },
            { label: tx('저장된 변환 결과', 'Stored conversions'), value: status.storedConversions.toLocaleString(), testId: 'pron-cache-count' },
            { label: tx('단어 수정', 'Word corrections'), value: status.wordCorrections.toLocaleString(), testId: 'pron-word-count' },
            { label: tx('줄 수정', 'Line corrections'), value: status.lineCorrections.toLocaleString(), testId: 'pron-line-count' },
            { label: tx('검토를 기다리는 제안', 'Suggestions waiting'), value: status.pendingSuggestions.toLocaleString(), testId: 'pron-pending-count' },
          ]}
        />
        <p className="text-sm text-muted">
          {tx(
            '한 번 변환한 가사는 저장해 두고 다시 변환하지 않습니다. 가사, 수정 내용, 설정이 바뀌면 자동으로 다시 변환합니다. 사전은 처음 쓸 때 메모리에 올라오며 일본어 사전이 가장 큽니다.',
            'Converted lyrics are stored and not converted again. They are converted anew whenever the lyrics, a correction or a setting changes. Dictionaries load into memory on first use; the Japanese one is the largest.',
          )}
        </p>
        {cleared !== null ? (
          <Notice tone="success" testId="pron-cache-cleared">
            {tx(`저장된 변환 결과 ${cleared}건을 삭제했습니다. 다음에 볼 때 다시 변환합니다.`, `${cleared} stored conversions were removed. They are made again when next shown.`)}
          </Notice>
        ) : null}
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        <div>
          <ConfirmButton
            label={tx('저장된 변환 결과 비우기', 'Clear the stored conversions')}
            confirmLabel={tx('모두 삭제', 'Yes, remove all')}
            disabled={busy}
            onConfirm={() => void clearCache()}
            testId="pron-cache-clear"
          />
        </div>
      </div>
    </Panel>
  );
}

// ---- settings ---------------------------------------------------------------------------------

function DefaultsEditor({ defaults, onChange }: { defaults: Record<string, TargetScript>; onChange: (next: Record<string, TargetScript>) => void }) {
  const tx = useTx();
  const [code, setCode] = useState('');
  const [script, setScript] = useState<TargetScript>('latin');
  const [problem, setProblem] = useState<string | null>(null);
  const entries = Object.entries(defaults).sort(([a], [b]) => a.localeCompare(b));

  const add = () => {
    const language = code.trim().toLowerCase();
    if (!/^[a-z]{2,3}$/.test(language)) {
      setProblem(tx('언어 코드는 ko, ja, th 처럼 영문 2–3자로 입력하세요.', 'A language code has 2–3 letters, such as ko, ja or th.'));
      return;
    }
    setProblem(null);
    onChange({ ...defaults, [language]: script });
    setCode('');
  };

  return (
    <div className="flex flex-col gap-2">
      {entries.length === 0 ? <p className="text-sm text-muted">{tx('(지정한 언어 없음 — 모든 언어가 아래 "그 밖의 언어" 문자를 씁니다)', '(none — every language uses the script for "other languages" below)')}</p> : null}
      {entries.map(([language, value]) => (
        <div key={language} className="grid items-end gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]" data-testid="pron-default-row" data-language={language}>
          <p className="flex min-h-11 items-center font-semibold">{languageName(language, tx)}</p>
          <SelectInput label={tx('기본 문자', 'Default script')} value={value} onChange={(next) => onChange({ ...defaults, [language]: next })} options={scriptOptions(tx)} testId={`pron-default-${language}`} />
          <Button
            variant="ghost"
            icon="trash"
            iconOnly
            aria-label={`${tx('삭제', 'Remove')}: ${language}`}
            title={tx('삭제', 'Remove')}
            onClick={() => {
              const next = { ...defaults };
              delete next[language];
              onChange(next);
            }}
          />
        </div>
      ))}
      <div className="grid items-end gap-2 border-t border-line pt-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
        <TextInput label={tx('앱 언어 코드', 'App language code')} value={code} onChange={setCode} placeholder="th" maxLength={3} mono testId="pron-default-new-code" />
        <SelectInput label={tx('기본 문자', 'Default script')} value={script} onChange={setScript} options={scriptOptions(tx)} testId="pron-default-new-script" />
        <Button icon="plus" onClick={add} data-testid="pron-default-add">
          {tx('추가', 'Add')}
        </Button>
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function SettingsCard() {
  const tx = useTx();
  return (
    <SettingCard settingKey="pronunciation.config">
      {({ draft, patch }) => (
        <div className="flex flex-col gap-4">
          <Group title={tx('제공할 변환기', 'Converters offered')} hint={tx('끈 언어 쌍은 사용자에게 "미지원"으로 안내되고 원문만 표시됩니다.', 'A pair that is switched off is shown to singers as "not supported", with the original lyrics only.')}>
            <div className="grid gap-1 md:grid-cols-2">
              {ADAPTER_IDS.map((id) => (
                <Switch
                  key={id}
                  label={pairName(id, tx)}
                  description={`${tx(...LEVEL_LABELS[ADAPTERS[id].level])} · ${tx(...METHOD_LABELS[ADAPTERS[id].method])}`}
                  checked={!draft.disabledAdapters.includes(id)}
                  onChange={(checked) => patch({ disabledAdapters: checked ? draft.disabledAdapters.filter((entry) => entry !== id) : [...draft.disabledAdapters, id] })}
                  testId={`pron-adapter-switch-${id}`}
                />
              ))}
            </div>
          </Group>
          <Group
            title={tx('앱 표시 언어별 기본 문자', 'Default script per app language')}
            hint={tx(
              '사용자가 문자를 직접 고르기 전에 보여 줄 발음 문자입니다. 접속 위치가 아니라 앱 표시 언어를 따릅니다 (예: 일본에 있어도 앱이 한국어면 한글).',
              'The script shown until a singer chooses one. It follows the language of the app, not the location (in Japan with the app in Korean: Hangul).',
            )}
          >
            <DefaultsEditor defaults={draft.defaults} onChange={(defaults) => patch({ defaults })} />
            <SelectInput label={tx('그 밖의 언어', 'Other languages')} value={draft.fallback} onChange={(fallback) => patch({ fallback })} options={scriptOptions(tx)} testId="pron-fallback" />
          </Group>
        </div>
      )}
    </SettingCard>
  );
}

// ---- try a text -------------------------------------------------------------------------------

function PreviewPanel() {
  const tx = useTx();
  const [adapter, setAdapter] = useState<AdapterId>('ja-hangul');
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ input: string[]; answer: ConvertResult; adapter: AdapterId } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { source, target } = ADAPTERS[adapter];

  const run = async () => {
    if (text.trim() === '') return;
    setBusy(true);
    setFailure(null);
    try {
      const answer = await adminApi<ConvertResult>('/pronunciation/preview', { method: 'POST', body: { text, language: source, target } });
      setResult({ input: text.split(/\r?\n/).slice(0, answer.lines.length), answer, adapter });
    } catch (cause) {
      setResult(null);
      setFailure(isAppError(cause) && cause.code === 'PRONUNCIATION_UNAVAILABLE' ? tx('발음 사전을 불러오지 못했습니다. 오류 기록을 확인하세요.', 'A pronunciation dictionary could not be loaded. See the error log.') : refusal(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={tx('변환해 보기', 'Try a text')} testId="pron-preview">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          {tx(
            '가사 몇 줄을 넣어 변환 결과를 확인합니다. 단어 수정은 반영되고, 특정 곡의 줄 수정은 반영되지 않습니다. 여기 입력한 글은 저장되지 않습니다.',
            'Paste a few lines to see how they are converted. Word corrections are applied; line corrections of a particular song are not. Nothing typed here is stored.',
          )}
        </p>
        <SelectInput
          label={tx('변환기', 'Converter')}
          value={adapter}
          onChange={setAdapter}
          options={ADAPTER_IDS.map((id) => ({ value: id, label: pairName(id, tx) }))}
          testId="pron-preview-adapter"
        />
        <TextInput label={tx('가사', 'Lyrics')} value={text} onChange={setText} multiline rows={5} lang={source} maxLength={8000} testId="pron-preview-text" />
        <div>
          <Button variant="primary" icon="play" disabled={busy || text.trim() === ''} onClick={() => void run()} data-testid="pron-preview-run">
            {busy ? tx('변환 중…', 'Converting…') : tx('변환', 'Convert')}
          </Button>
        </div>
        {failure ? (
          <Notice tone="danger" testId="pron-preview-error">
            {failure}
          </Notice>
        ) : null}
        {result ? (
          <div className="flex flex-col gap-2" data-testid="pron-preview-result" data-level={result.answer.support.level}>
            <p className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold">{pairName(result.adapter, tx)}</span>
              <Badge tone={LEVEL_TONE[result.answer.support.level]}>{tx(...LEVEL_LABELS[result.answer.support.level])}</Badge>
              <Badge>{tx(...METHOD_LABELS[result.answer.support.method])}</Badge>
            </p>
            {result.answer.support.level === 'unsupported' ? (
              <Notice tone="warning" testId="pron-preview-off">
                {tx('이 변환기는 꺼져 있어 원문이 그대로 표시됩니다.', 'This converter is switched off, so the original text is shown as it is.')}
              </Notice>
            ) : null}
            <ol className="flex flex-col gap-1.5">
              {result.answer.lines.map((line, index) => (
                <li key={index} className="rounded-skin-md border border-line p-2" data-testid="pron-preview-line" data-coverage={line.coverage}>
                  <p className="break-words text-sm text-muted" lang={ADAPTERS[result.adapter].source}>
                    {result.input[index] ?? ''}
                  </p>
                  <p className="break-words font-semibold" data-testid="pron-preview-converted">
                    {line.text}
                  </p>
                  {line.coverage === 'partial' || line.coverage === 'none' ? (
                    <p className="text-sm text-warning">
                      {line.coverage === 'partial' ? tx('일부 낱말은 변환하지 못해 원문 그대로입니다.', 'Some words could not be converted and stay as written.') : tx('변환하지 못했습니다.', 'Could not be converted.')}
                    </p>
                  ) : null}
                  {line.guessed.length > 0 ? (
                    <p className="break-words text-sm text-muted" data-testid="pron-preview-guessed">
                      {tx('철자로 추정한 낱말', 'Guessed from the spelling')}: {line.guessed.join(', ')}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
            {result.answer.support.limits.length > 0 ? (
              <ul className="list-disc ps-5 text-sm text-muted" data-testid="pron-preview-limits">
                {result.answer.support.limits.map((limit) => (
                  <li key={limit}>{tx(...LIMIT_LABELS[limit])}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

// ---- corrections ------------------------------------------------------------------------------

function OverrideList({ overrides, songs, onRemoved }: { overrides: OverrideRecord[]; songs: Map<string, LyricsSummary>; onRemoved: () => Promise<void> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [failure, setFailure] = useState<string | null>(null);

  const remove = async (id: number) => {
    setFailure(null);
    try {
      await adminApi(`/pronunciation/overrides/${id}`, { method: 'DELETE' });
    } catch (cause) {
      setFailure(message(cause));
    }
    await onRemoved();
  };

  if (overrides.length === 0) return <p className="text-sm text-muted">{tx('(없음)', '(none)')}</p>;
  return (
    <>
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
      <ul className="flex flex-col gap-2">
        {overrides.map((entry) => {
          const song = entry.scope === 'line' ? songs.get(entry.lyricsId) : undefined;
          return (
            <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 rounded-skin-md border border-line p-3" data-testid="pron-override" data-scope={entry.scope} data-id={entry.id}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm">
                  {entry.scope === 'word' ? (
                    <Badge>{`${entry.language in SOURCE_LABELS ? tx(...SOURCE_LABELS[entry.language as SourceLanguage]) : entry.language} → ${tx(...SCRIPT_LABELS[entry.target])}`}</Badge>
                  ) : (
                    <>
                      <span className="break-words font-semibold">{song ? songName(song) : entry.lyricsId}</span>
                      <Badge>{tx(...SCRIPT_LABELS[entry.target])}</Badge>
                    </>
                  )}
                </p>
                <p className="mt-1 break-words">
                  <span className="text-muted" data-testid="pron-override-source">
                    {entry.source}
                  </span>{' '}
                  →{' '}
                  <span className="font-semibold" data-testid="pron-override-replacement">
                    {entry.replacement}
                  </span>
                </p>
                <p className="break-words text-xs text-muted">
                  {entry.note ? `${entry.note} · ` : ''}
                  {formatDateTime(entry.updatedAt, lang)}
                </p>
              </div>
              <ConfirmButton label={tx('삭제', 'Remove')} confirmLabel={tx('삭제 확인', 'Yes, remove')} onConfirm={() => void remove(entry.id)} testId="pron-override-delete" />
            </li>
          );
        })}
      </ul>
    </>
  );
}

function WordCorrections({ overrides, onChanged }: { overrides: OverrideRecord[]; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [adapter, setAdapter] = useState<AdapterId>('en-hangul');
  const [source, setSource] = useState('');
  const [replacement, setReplacement] = useState('');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<OverrideRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setSaved(null);
    if (source.trim() === '' || replacement.trim() === '') {
      setFailure(tx('낱말과 발음을 모두 입력하세요.', 'Enter both the word and its pronunciation.'));
      return;
    }
    if (/\s/.test(source.trim())) {
      setFailure(tx('단어 수정은 띄어쓰기 없는 낱말 하나에만 쓸 수 있습니다. 여러 낱말은 아래 "줄 수정"을 쓰세요.', 'A word correction is for one word without spaces. Use a line correction below for more.'));
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const record = await adminApi<OverrideRecord>('/pronunciation/overrides', {
        method: 'PUT',
        body: { scope: 'word', language: ADAPTERS[adapter].source, target: ADAPTERS[adapter].target, source, replacement, note },
      });
      setSaved(record);
      setSource('');
      setReplacement('');
      setNote('');
    } catch (cause) {
      setFailure(refusal(cause));
    } finally {
      setBusy(false);
    }
    await onChanged();
  };

  return (
    <Panel title={tx('단어 수정', 'Word corrections')} testId="pron-words">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          {tx(
            '한 낱말의 발음을 직접 정합니다. 그 낱말이 나오는 모든 곡에 변환기보다 먼저 적용됩니다. 같은 낱말을 다시 저장하면 이전 수정이 바뀝니다.',
            'Set the pronunciation of one word by hand. It is used before the converter in every song the word appears in. Saving the same word again replaces the earlier correction.',
          )}
        </p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <SelectInput label={tx('변환기', 'Converter')} value={adapter} onChange={setAdapter} options={ADAPTER_IDS.map((id) => ({ value: id, label: pairName(id, tx) }))} testId="pron-word-adapter" />
          <TextInput label={tx('낱말 (원문)', 'Word (as written)')} value={source} onChange={setSource} lang={ADAPTERS[adapter].source} maxLength={400} testId="pron-word-source" />
          <TextInput label={tx('발음', 'Pronunciation')} value={replacement} onChange={setReplacement} maxLength={400} testId="pron-word-replacement" />
          <TextInput label={tx('메모 (선택)', 'Note (optional)')} value={note} onChange={setNote} maxLength={200} testId="pron-word-note" />
        </div>
        <div>
          <Button variant="primary" icon="check" disabled={busy} onClick={() => void save()} data-testid="pron-word-save">
            {tx('단어 수정 저장', 'Save the word correction')}
          </Button>
        </div>
        {failure ? (
          <Notice tone="danger" title={tx('저장하지 않았습니다', 'Not saved')} testId="pron-word-error">
            {failure}
          </Notice>
        ) : null}
        {saved ? (
          <Notice tone="success" testId="pron-word-saved">
            {tx(`저장했습니다: ${saved.source} → ${saved.replacement}`, `Saved: ${saved.source} → ${saved.replacement}`)}
          </Notice>
        ) : null}
        <OverrideList overrides={overrides.filter((entry) => entry.scope === 'word')} songs={new Map()} onRemoved={onChanged} />
      </div>
    </Panel>
  );
}

function LineCorrections({ overrides, songs, onChanged }: { overrides: OverrideRecord[]; songs: LyricsSummary[]; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [lyricsId, setLyricsId] = useState('');
  const [target, setTarget] = useState<TargetScript | ''>('');
  const [lines, setLines] = useState<SongLines | null>(null);
  const [loading, setLoading] = useState(false);
  const [original, setOriginal] = useState('');
  const [replacement, setReplacement] = useState('');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const byId = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const song = byId.get(lyricsId);
  const targets = useMemo(() => (song ? convertibleTargets(song.language) : []), [song]);

  // The lines of the chosen song, with what singers see for them now.
  useEffect(() => {
    setLines(null);
    setOriginal('');
    setReplacement('');
    if (lyricsId === '' || target === '') return;
    let current = true;
    setLoading(true);
    setFailure(null);
    adminApi<SongLines>(`/pronunciation/lines?lyricsId=${encodeURIComponent(lyricsId)}&target=${target}`)
      .then((answer) => {
        if (current) setLines(answer);
      })
      .catch((cause: unknown) => {
        if (current) setFailure(message(cause));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [lyricsId, target]);

  // A correction belongs to the words of a line: a line that is sung several times is listed once.
  const choices = useMemo(() => {
    const seen = new Set<string>();
    return (lines?.lines ?? []).filter((line) => {
      if (line.original.trim() === '' || seen.has(line.original)) return false;
      seen.add(line.original);
      return true;
    });
  }, [lines]);
  const chosen = choices.find((line) => line.original === original);

  const chooseSong = (id: string) => {
    setSaved(false);
    setLyricsId(id);
    const next = byId.get(id);
    const possible = next ? convertibleTargets(next.language) : [];
    setTarget(possible[0] ?? '');
  };

  const chooseLine = (value: string) => {
    setSaved(false);
    setOriginal(value);
    // Start from what is shown now: usually only a word or two needs changing.
    setReplacement(choices.find((line) => line.original === value)?.shown ?? '');
  };

  const save = async () => {
    setSaved(false);
    if (!chosen || target === '' || replacement.trim() === '') {
      setFailure(tx('곡, 줄, 고친 발음을 모두 정하세요.', 'Choose the song and the line, and enter the corrected pronunciation.'));
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await adminApi<OverrideRecord>('/pronunciation/overrides', { method: 'PUT', body: { scope: 'line', lyricsId, target, source: chosen.original, replacement, note } });
      setSaved(true);
      setOriginal('');
      setReplacement('');
      setNote('');
      setLines(await adminApi<SongLines>(`/pronunciation/lines?lyricsId=${encodeURIComponent(lyricsId)}&target=${target}`));
    } catch (cause) {
      setFailure(refusal(cause));
    } finally {
      setBusy(false);
    }
    await onChanged();
  };

  return (
    <Panel title={tx('줄 수정', 'Line corrections')} testId="pron-lines">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          {tx(
            '한 곡의 한 줄을 통째로 직접 적습니다. 그 곡에서 같은 줄이 나올 때마다 변환 결과 대신 표시되고, 사용자 화면에는 "수정됨" 표시가 붙습니다. 사용자의 수정 제안을 반영해도 줄 수정이 만들어집니다.',
            'Write one line of one song by hand. It replaces the converted line wherever that line is sung in the song, and singers see it marked as corrected. Accepting a singer’s suggestion also creates a line correction.',
          )}
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <SelectInput
            label={tx('곡', 'Song')}
            value={lyricsId}
            onChange={chooseSong}
            options={[{ value: '', label: tx('— 고르세요 —', '— choose —') }, ...songs.map((entry) => ({ value: entry.id, label: songName(entry) }))]}
            testId="pron-line-song"
          />
          {song && targets.length > 0 ? (
            <SelectInput<TargetScript | ''>
              label={tx('발음 문자', 'Script')}
              value={target}
              onChange={(next) => {
                setSaved(false);
                setTarget(next);
              }}
              options={scriptOptions(tx, targets)}
              testId="pron-line-target"
            />
          ) : null}
        </div>
        {song && targets.length === 0 ? (
          <Notice tone="warning" testId="pron-line-unsupported">
            {tx('이 곡의 언어는 변환기가 없어 발음 가사가 표시되지 않습니다. 줄 수정을 만들 수 없습니다.', 'There is no converter for the language of this song, so no pronunciation lyrics are shown and no line can be corrected.')}
          </Notice>
        ) : null}
        {loading ? <Spinner label={tx('가사를 불러오는 중…', 'Loading the lines…')} /> : null}
        {lines && choices.length > 0 ? (
          <>
            <SelectInput
              label={tx('고칠 줄', 'Line to correct')}
              value={original}
              onChange={chooseLine}
              options={[{ value: '', label: tx('— 고르세요 —', '— choose —') }, ...choices.map((line) => ({ value: line.original, label: `${line.index + 1}. ${line.original}${line.corrected ? tx(' (수정됨)', ' (corrected)') : ''}` }))]}
              testId="pron-line-original"
            />
            {chosen ? (
              <>
                <p className="break-words text-sm text-muted">
                  {tx('지금 표시되는 발음', 'Shown now')}: <span data-testid="pron-line-shown">{chosen.shown}</span>
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <TextInput label={tx('고친 발음', 'Corrected pronunciation')} value={replacement} onChange={setReplacement} maxLength={400} testId="pron-line-replacement" />
                  <TextInput label={tx('메모 (선택)', 'Note (optional)')} value={note} onChange={setNote} maxLength={200} testId="pron-line-note" />
                </div>
                <div>
                  <Button variant="primary" icon="check" disabled={busy} onClick={() => void save()} data-testid="pron-line-save">
                    {tx('줄 수정 저장', 'Save the line correction')}
                  </Button>
                </div>
              </>
            ) : null}
          </>
        ) : null}
        {failure ? (
          <Notice tone="danger" title={tx('저장하지 않았습니다', 'Not saved')} testId="pron-line-error">
            {failure}
          </Notice>
        ) : null}
        {saved ? (
          <Notice tone="success" testId="pron-line-saved">
            {tx('저장했습니다. 이 곡을 다음에 볼 때부터 고친 줄이 표시됩니다.', 'Saved. The corrected line is shown the next time the song is opened.')}
          </Notice>
        ) : null}
        <OverrideList overrides={overrides.filter((entry) => entry.scope === 'line')} songs={byId} onRemoved={onChanged} />
      </div>
    </Panel>
  );
}

// ---- suggestions from singers -----------------------------------------------------------------

function SuggestionRow({ entry, song, onReviewed }: { entry: SuggestionRecord; song: LyricsSummary | undefined; onReviewed: () => Promise<void> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [text, setText] = useState(entry.suggestion);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const review = async (decision: 'accept' | 'reject') => {
    setBusy(true);
    setFailure(null);
    try {
      await adminApi(`/pronunciation/suggestions/${entry.id}/review`, { method: 'POST', body: decision === 'accept' ? { decision, replacement: text } : { decision } });
    } catch (cause) {
      setFailure(isAppError(cause) && cause.code === 'CONFLICT' ? tx('이미 처리된 제안입니다.', 'This suggestion was already decided.') : refusal(cause));
    } finally {
      setBusy(false);
    }
    await onReviewed();
  };

  return (
    <li className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="pron-suggestion" data-id={entry.id} data-status={entry.status}>
      <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="break-words font-semibold">{song ? songName(song) : entry.lyricsId}</span>
        <Badge>{tx(`${entry.lineIndex + 1}번째 줄`, `line ${entry.lineIndex + 1}`)}</Badge>
        <Badge>{tx(...SCRIPT_LABELS[entry.target])}</Badge>
        {entry.status === 'accepted' ? <Badge tone="success">{tx('반영함', 'Accepted')}</Badge> : entry.status === 'rejected' ? <Badge tone="danger">{tx('거절함', 'Rejected')}</Badge> : <Badge tone="warning">{tx('검토 대기', 'Waiting')}</Badge>}
      </p>
      <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-muted">{tx('원문', 'Original')}</dt>
        <dd className="break-words" lang={song?.language} data-testid="pron-suggestion-original">
          {entry.original}
        </dd>
        <dt className="text-muted">{tx('보이던 발음', 'Was shown')}</dt>
        <dd className="break-words" data-testid="pron-suggestion-shown">
          {entry.shown}
        </dd>
        {entry.status === 'pending' ? null : (
          <>
            <dt className="text-muted">{tx('제안', 'Suggestion')}</dt>
            <dd className="break-words font-semibold" data-testid="pron-suggestion-text-read">
              {entry.suggestion}
            </dd>
          </>
        )}
      </dl>
      {entry.status === 'pending' ? (
        <>
          <TextInput
            label={tx('제안된 발음 (반영 전에 고칠 수 있습니다)', 'Suggested pronunciation (you can edit it before accepting)')}
            value={text}
            onChange={setText}
            maxLength={400}
            testId="pron-suggestion-text"
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon="check" disabled={busy || text.trim() === ''} onClick={() => void review('accept')} data-testid="pron-suggestion-accept">
              {tx('반영', 'Accept')}
            </Button>
            <Button icon="close" disabled={busy} onClick={() => void review('reject')} data-testid="pron-suggestion-reject">
              {tx('거절', 'Reject')}
            </Button>
          </div>
        </>
      ) : null}
      <p className="text-xs text-muted">
        {tx('받은 시각', 'Received')}: {formatDateTime(entry.createdAt, lang)}
        {entry.reviewedAt ? ` · ${tx('처리한 시각', 'Decided')}: ${formatDateTime(entry.reviewedAt, lang)}` : ''}
      </p>
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
    </li>
  );
}

function SuggestionsPanel({ songs, onChanged }: { songs: Map<string, LyricsSummary>; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [filter, setFilter] = useState<SuggestionStatus | 'all'>('pending');
  const state = useAdminData<{ suggestions: SuggestionRecord[] }>(`/pronunciation/suggestions?status=${filter}`);

  return (
    <Panel title={tx('사용자의 발음 수정 제안', 'Suggestions from singers')} testId="pron-suggestions">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          {tx(
            '사용자가 가사 화면에서 보낸 제안입니다. 반영하면 그 줄의 "줄 수정"이 되어 모든 사용자에게 표시됩니다. 제안에는 사용자를 알아볼 수 있는 정보가 저장되지 않으며, 처리한 제안은 90일 뒤 자동으로 지워집니다.',
            'Sent by singers from the lyrics screen. An accepted suggestion becomes a line correction and is shown to everyone. Nothing that identifies the sender is stored with a suggestion, and decided suggestions are deleted after 90 days.',
          )}
        </p>
        <Segmented
          label={tx('보기', 'Show')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'pending', label: tx('검토 대기', 'Waiting') },
            { value: 'accepted', label: tx('반영함', 'Accepted') },
            { value: 'rejected', label: tx('거절함', 'Rejected') },
            { value: 'all', label: tx('전체', 'All') },
          ]}
          testId="pron-suggestions-filter"
        />
        <Loadable state={state}>
          {(data) =>
            data.suggestions.length === 0 ? (
              <EmptyState
                icon="check"
                title={filter === 'pending' ? tx('검토할 제안이 없습니다', 'No suggestions are waiting') : tx('해당하는 제안이 없습니다', 'Nothing here')}
                testId="pron-suggestions-empty"
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {data.suggestions.map((entry) => (
                  <SuggestionRow
                    key={entry.id}
                    entry={entry}
                    song={songs.get(entry.lyricsId)}
                    onReviewed={async () => {
                      await Promise.all([state.reload(), onChanged()]);
                    }}
                  />
                ))}
              </ul>
            )
          }
        </Loadable>
      </div>
    </Panel>
  );
}

/** §17 언어 및 발음 설정 · §8 (M06): converters, defaults, corrections and suggestions. */
export function PronunciationSection() {
  const tx = useTx();
  const status = useAdminData<PronunciationStatus>('/pronunciation/status');
  const overrides = useAdminData<{ overrides: OverrideRecord[] }>('/pronunciation/overrides');
  const lyrics = useAdminData<LyricsOverview>('/lyrics');

  const songs = useMemo(() => (lyrics.data ? [...lyrics.data.lyrics, ...lyrics.data.status.builtin.songs] : []), [lyrics.data]);
  const songsById = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);
  const changed = async () => {
    await Promise.all([status.reload(), overrides.reload()]);
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={tx('발음 가사', 'Pronunciation lyrics')}
        description={tx(
          '외국어 노래의 가사를 사용자가 읽을 수 있는 문자로 소리 나는 대로 적어 보여 주는 기능입니다. 번역이 아닙니다.',
          'Shows the words of a song in a script the singer can read, written as they sound. This is not translation.',
        )}
      />
      <Board
        cards={[
          {
            id: 'pron-suggestions',
            title: tx('손님의 수정 제안', 'Suggestions'),
            value: status.data ? tx(`대기 ${status.data.pendingSuggestions}건`, `${status.data.pendingSuggestions} waiting`) : '—',
            tone: status.data?.pendingSuggestions ? 'warning' : undefined,
            content: <SuggestionsPanel songs={songsById} onChanged={changed} />,
          },
          {
            id: 'pron-words',
            title: tx('단어 수정', 'Word corrections'),
            value: status.data ? tx(`${status.data.wordCorrections}개`, `${status.data.wordCorrections}`) : '—',
            content: <Loadable state={overrides}>{(data) => <WordCorrections overrides={data.overrides} onChanged={changed} />}</Loadable>,
          },
          {
            id: 'pron-lines',
            title: tx('줄 수정', 'Line corrections'),
            value: status.data ? tx(`${status.data.lineCorrections}개`, `${status.data.lineCorrections}`) : '—',
            content: <Loadable state={overrides}>{(data) => <LineCorrections overrides={data.overrides} songs={songs} onChanged={changed} />}</Loadable>,
          },
          { id: 'pron-preview', title: tx('변환해 보기', 'Try a text'), value: tx('해 보기', 'Try'), content: <PreviewPanel /> },
          {
            id: 'pron-status',
            title: tx('변환기 상태', 'Converters'),
            value: status.data ? tx(`${status.data.adapters.filter((adapter) => adapter.enabled).length}/${status.data.adapters.length} 켜짐`, `${status.data.adapters.filter((adapter) => adapter.enabled).length}/${status.data.adapters.length} on`) : '—',
            content: <Loadable state={status}>{(data) => <StatusPanel status={data} reload={status.reload} />}</Loadable>,
          },
          { id: 'pron-config', title: tx('발음 설정', 'Settings'), value: tx('설정', 'Settings'), content: <SettingsCard /> },
        ]}
      />
    </div>
  );
}
