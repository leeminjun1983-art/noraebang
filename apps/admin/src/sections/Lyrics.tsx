'use client';

import { useMemo, useState } from 'react';
import { LYRICS_LIMITS, parseLrc, RIGHTS_BASES, type RightsBasis } from '@gk/lyrics';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, EmptyState, Notice, Panel, Spinner, Switch } from '@gk/ui';
import { CheckboxRow, ConfirmButton, SelectInput, TextInput, VideoIdsInput } from '@/components/fields';
import { Facts, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { Board, LIST_BOX } from '@/components/Board';
import { SettingCard } from '@/components/SettingCard';
import { adminApi } from '@/lib/api';
import { formatDateTime, useAdminLang, useTx, type Tx } from '@/lib/tx';

/** Same shapes as the server's lyrics service (apps/server/src/services/lyrics.ts). */
export interface LyricsSummary {
  id: string;
  title: string;
  artist: string;
  language: string;
  synced: boolean;
  lineCount: number;
  rights: RightsBasis;
  attribution: string;
  videoIds: string[];
  updatedAt: string | null;
}

interface LyricsDetail extends LyricsSummary {
  lrc: string;
  warnings: string[];
  readOnly: boolean;
}

export interface LyricsOverview {
  status: {
    operatorCount: number;
    builtin: { enabled: boolean; songs: LyricsSummary[] };
    licensedProvider: { configured: boolean; id: string | null; name: string | null; enabled: boolean };
  };
  lyrics: LyricsSummary[];
}

export const RIGHTS_LABELS: Record<RightsBasis, [string, string]> = {
  'public-domain': ['저작권 소멸 (전통곡·오래된 곡)', 'Public domain (copyright expired)'],
  licensed: ['권리자 또는 가사 제공 업체와 계약', 'Licensed by the rights holder or a lyrics provider'],
  'own-work': ['직접 쓴 가사', 'Own work'],
  'open-license': ['공개 라이선스 (출처에 라이선스 표기)', 'Open licence (named in the credit)'],
};

const RIGHTS_SHORT: Record<RightsBasis, [string, string]> = {
  'public-domain': ['저작권 소멸', 'Public domain'],
  licensed: ['계약', 'Licensed'],
  'own-work': ['직접 쓴 가사', 'Own work'],
  'open-license': ['공개 라이선스', 'Open licence'],
};

/** Languages offered in the list; any other language is typed as its code. */
export const LYRIC_LANGUAGES: ReadonlyArray<{ code: string; name: [string, string] }> = [
  { code: 'ko', name: ['한국어', 'Korean'] },
  { code: 'ja', name: ['일본어', 'Japanese'] },
  { code: 'en', name: ['영어', 'English'] },
  { code: 'zh', name: ['중국어', 'Chinese'] },
  { code: 'es', name: ['스페인어', 'Spanish'] },
  { code: 'fr', name: ['프랑스어', 'French'] },
  { code: 'de', name: ['독일어', 'German'] },
  { code: 'pt', name: ['포르투갈어', 'Portuguese'] },
  { code: 'it', name: ['이탈리아어', 'Italian'] },
  { code: 'ru', name: ['러시아어', 'Russian'] },
  { code: 'vi', name: ['베트남어', 'Vietnamese'] },
  { code: 'th', name: ['태국어', 'Thai'] },
  { code: 'id', name: ['인도네시아어', 'Indonesian'] },
  { code: 'tl', name: ['필리핀어', 'Filipino'] },
  { code: 'hi', name: ['힌디어', 'Hindi'] },
  { code: 'ar', name: ['아랍어', 'Arabic'] },
];
const OTHER_LANGUAGE = 'other';
const LANGUAGE_CODE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export function languageName(code: string, tx: Tx): string {
  const primary = code.toLowerCase().split('-')[0] ?? code;
  const known = LYRIC_LANGUAGES.find((language) => language.code === primary);
  return known ? `${tx(known.name[0], known.name[1])} (${code})` : code;
}

export function songName(song: { title: string; artist: string }): string {
  return song.artist ? `${song.title} — ${song.artist}` : song.title;
}

/** The server explains refusals in English; the dashboard adds what kind of refusal it was. */
function explain(cause: unknown, tx: Tx): { title: string; detail: string } {
  const detail = cause instanceof Error ? cause.message : String(cause);
  if (isAppError(cause)) {
    if (cause.code === 'LYRICS_LICENSE_REQUIRED') return { title: tx('표시할 권리가 확인되지 않아 저장하지 않았습니다', 'Not saved: the right to show these lyrics is not confirmed'), detail };
    if (cause.code === 'LYRICS_INVALID_LRC') return { title: tx('가사 내용을 읽을 수 없어 저장하지 않았습니다', 'Not saved: the lyrics text could not be read'), detail };
    if (cause.code === 'VALIDATION_FAILED') {
      const issues = Array.isArray(cause.details) ? (cause.details as Array<{ path?: string; message?: string }>).map((issue) => `${issue.path ?? ''}: ${issue.message ?? ''}`).join(' · ') : '';
      return { title: tx('입력값에 문제가 있어 저장하지 않았습니다', 'Not saved: some of the input is not valid'), detail: issues || detail };
    }
  }
  return { title: tx('저장하지 못했습니다', 'Could not save'), detail };
}

function SongFacts({ song }: { song: LyricsSummary }) {
  const tx = useTx();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge>{languageName(song.language, tx)}</Badge>
      <Badge tone={song.synced ? 'success' : 'neutral'}>{song.synced ? tx('싱크 지원', 'Timed') : tx('싱크 없음', 'No timing')}</Badge>
      <Badge>{tx(`${song.lineCount}줄`, `${song.lineCount} lines`)}</Badge>
      <Badge tone="primary">{tx(RIGHTS_SHORT[song.rights][0], RIGHTS_SHORT[song.rights][1])}</Badge>
    </div>
  );
}

// ---- editor -----------------------------------------------------------------------------------

interface Draft {
  title: string;
  artist: string;
  /** A code from the list, or OTHER_LANGUAGE. */
  language: string;
  languageOther: string;
  lrc: string;
  rights: RightsBasis | '';
  attribution: string;
  videoIds: string[];
  rightsConfirmed: boolean;
}

const EMPTY_DRAFT: Draft = { title: '', artist: '', language: 'ko', languageOther: '', lrc: '', rights: '', attribution: '', videoIds: [], rightsConfirmed: false };

function draftOf(detail: LyricsDetail): Draft {
  const listed = LYRIC_LANGUAGES.some((language) => language.code === detail.language);
  return {
    title: detail.title,
    artist: detail.artist,
    language: listed ? detail.language : OTHER_LANGUAGE,
    languageOther: listed ? '' : detail.language,
    lrc: detail.lrc,
    rights: detail.rights,
    attribution: detail.attribution,
    videoIds: detail.videoIds,
    // Confirmed again with every change: the statement belongs to the text being saved now.
    rightsConfirmed: false,
  };
}

/** Register or change lyrics. Mounted only while open, so it always starts from `initial`. */
function LyricsEditor({ initial, editingId, onSaved, onCancel }: { initial: Draft; editingId: string | null; onSaved: (saved: LyricsDetail) => void; onCancel: () => void }) {
  const tx = useTx();
  const [draft, setDraft] = useState<Draft>(initial);
  const [problems, setProblems] = useState<string[]>([]);
  const [failure, setFailure] = useState<{ title: string; detail: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (partial: Partial<Draft>) => setDraft((current) => ({ ...current, ...partial }));

  const language = draft.language === OTHER_LANGUAGE ? draft.languageOther.trim() : draft.language;
  const parsed = useMemo(() => (draft.lrc.trim() === '' ? null : parseLrc(draft.lrc)), [draft.lrc]);

  const changeLrc = (lrc: string) => {
    // Title and artist written in the pasted text ([ti:…], [ar:…]) fill empty fields; nothing typed is replaced.
    const result = lrc.trim() === '' ? null : parseLrc(lrc);
    const meta = result?.ok ? result.value.meta : {};
    setDraft((current) => ({
      ...current,
      lrc,
      title: current.title.trim() === '' && meta.title ? meta.title.slice(0, 200) : current.title,
      artist: current.artist.trim() === '' && meta.artist ? meta.artist.slice(0, 200) : current.artist,
    }));
  };

  const check = (): string[] => {
    const found: string[] = [];
    if (draft.title.trim() === '') found.push(tx('곡 제목을 입력하세요.', 'Enter the song title.'));
    if (!LANGUAGE_CODE.test(language)) found.push(tx('가사의 언어를 고르거나 언어 코드를 입력하세요 (예: ko, zh-Hant).', 'Choose the language of the lyrics or type its code (for example ko, zh-Hant).'));
    if (parsed === null) found.push(tx('가사를 입력하세요.', 'Enter the lyrics.'));
    else if (!parsed.ok) found.push(`${tx('가사 내용을 읽을 수 없습니다', 'The lyrics text could not be read')}: ${parsed.error}`);
    if (draft.rights === '') found.push(tx('이 가사를 표시할 수 있는 근거를 고르세요.', 'Choose why these lyrics may be shown.'));
    if (draft.attribution.trim().length < 3) found.push(tx('가사와 함께 표시할 출처(작사가·라이선스·제공 업체)를 입력하세요.', 'Enter the credit shown with the lyrics (author, licence or provider).'));
    if (!draft.rightsConfirmed) found.push(tx('가사를 표시할 권리가 있음을 확인(체크)해야 저장할 수 있습니다.', 'Tick the confirmation that the service may show these lyrics.'));
    return found;
  };

  const save = async () => {
    setFailure(null);
    const found = check();
    setProblems(found);
    if (found.length > 0) return;
    setSaving(true);
    try {
      const body = {
        title: draft.title,
        artist: draft.artist,
        language,
        lrc: draft.lrc,
        rights: draft.rights,
        attribution: draft.attribution,
        rightsConfirmed: draft.rightsConfirmed,
        videoIds: draft.videoIds,
      };
      const saved = editingId
        ? await adminApi<LyricsDetail>(`/lyrics/${encodeURIComponent(editingId)}`, { method: 'PUT', body })
        : await adminApi<LyricsDetail>('/lyrics', { method: 'POST', body });
      onSaved(saved);
    } catch (cause) {
      setFailure(explain(cause, tx));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title={editingId ? tx('가사 수정', 'Change lyrics') : tx('새 가사 등록', 'Register lyrics')} testId="lyrics-editor">
      <div className="flex flex-col gap-4 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <TextInput label={tx('곡 제목', 'Song title')} value={draft.title} onChange={(title) => set({ title })} maxLength={200} testId="lyrics-editor-title" />
          <TextInput label={tx('가수 (선택)', 'Artist (optional)')} value={draft.artist} onChange={(artist) => set({ artist })} maxLength={200} testId="lyrics-editor-artist" />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <SelectInput
            label={tx('가사의 언어', 'Language of the lyrics')}
            hint={tx('발음 가사는 이 언어에 맞는 변환기로 만들어집니다.', 'Pronunciation lyrics are made with the converter for this language.')}
            value={draft.language}
            onChange={(next) => set({ language: next })}
            options={[
              ...LYRIC_LANGUAGES.map((entry) => ({ value: entry.code, label: `${tx(entry.name[0], entry.name[1])} (${entry.code})` })),
              { value: OTHER_LANGUAGE, label: tx('다른 언어 (코드 직접 입력)', 'Another language (type its code)') },
            ]}
            testId="lyrics-editor-language"
          />
          {draft.language === OTHER_LANGUAGE ? (
            <TextInput
              label={tx('언어 코드', 'Language code')}
              hint={tx('예: sv, pl, zh-Hant', 'For example sv, pl, zh-Hant')}
              value={draft.languageOther}
              onChange={(languageOther) => set({ languageOther })}
              maxLength={20}
              mono
              testId="lyrics-editor-language-other"
            />
          ) : null}
        </div>

        <TextInput
          label={tx('가사 (LRC 형식 또는 줄글)', 'Lyrics (LRC format or plain lines)')}
          hint={tx(
            '각 줄 앞에 [분:초.백분의일초] 시간을 쓰면 재생 위치에 맞춰 줄이 강조됩니다. 예: [00:12.50]첫 줄 가사. 시간 없이 줄글만 넣으면 "싱크 미지원"으로 표시됩니다. 일본어 가사의 읽는 법은 漢字《かんじ》 처럼 적을 수 있습니다.',
            'A time in front of each line — [minutes:seconds.hundredths] — lets the line be highlighted while the song plays, for example [00:12.50]First line. Plain lines without times are shown as "sync not supported". Readings in Japanese lyrics can be written as 漢字《かんじ》.',
          )}
          value={draft.lrc}
          onChange={changeLrc}
          multiline
          rows={14}
          mono
          lang={LANGUAGE_CODE.test(language) ? language : undefined}
          maxLength={LYRICS_LIMITS.maxTextLength}
          testId="lyrics-editor-lrc"
        />
        {parsed === null ? null : parsed.ok ? (
          <Notice tone="info" testId="lyrics-editor-check">
            <p data-synced={parsed.value.synced} data-lines={parsed.value.lines.filter((line) => line.text !== '').length} data-testid="lyrics-editor-check-summary">
              {tx(
                `가사 ${parsed.value.lines.filter((line) => line.text !== '').length}줄 · ${parsed.value.synced ? '시간 정보 있음 (싱크 지원)' : '시간 정보 없음 (싱크 미지원)'}`,
                `${parsed.value.lines.filter((line) => line.text !== '').length} lines · ${parsed.value.synced ? 'timed (lines follow the song)' : 'no timing (sync not supported)'}`,
              )}
            </p>
            {parsed.value.warnings.length > 0 ? (
              <ul className="mt-1 list-disc ps-5" data-testid="lyrics-editor-warnings">
                {parsed.value.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </Notice>
        ) : (
          <Notice tone="danger" title={tx('가사 내용을 읽을 수 없습니다', 'The lyrics text could not be read')} testId="lyrics-editor-check">
            {parsed.error}
          </Notice>
        )}

        <VideoIdsInput
          label={tx('이 가사를 쓸 YouTube 영상 (선택)', 'YouTube videos these lyrics belong to (optional)')}
          hint={tx(
            '싱크 가사는 영상마다 시간이 다르므로, 시간을 맞춘 영상을 여기에 연결하세요. 영상 하나에는 가사 하나만 연결됩니다.',
            'Timed lyrics fit one recording, so name the videos they were timed for. A video has one set of lyrics.',
          )}
          values={draft.videoIds}
          onChange={(videoIds) => set({ videoIds })}
          testId="lyrics-editor-videos"
        />

        <div className="grid gap-3 md:grid-cols-2">
          <SelectInput<RightsBasis | ''>
            label={tx('표시할 수 있는 근거', 'Why these lyrics may be shown')}
            value={draft.rights}
            onChange={(rights) => set({ rights })}
            options={[{ value: '', label: tx('— 고르세요 —', '— choose —') }, ...RIGHTS_BASES.map((basis) => ({ value: basis, label: tx(RIGHTS_LABELS[basis][0], RIGHTS_LABELS[basis][1]) }))]}
            testId="lyrics-editor-rights"
          />
          <TextInput
            label={tx('출처 표기 (가사와 함께 표시됨)', 'Credit (shown with the lyrics)')}
            hint={tx('작사가, 라이선스 이름, 제공 업체 등', 'Author, name of the licence, provider …')}
            value={draft.attribution}
            onChange={(attribution) => set({ attribution })}
            maxLength={300}
            testId="lyrics-editor-attribution"
          />
        </div>
        <CheckboxRow
          label={tx('이 가사를 서비스에 표시할 권리가 있음을 확인합니다.', 'I confirm that the service may show these lyrics.')}
          hint={tx(
            '저작권이 있는 가사는 권리자 또는 정식 가사 제공 업체의 허락 없이 등록할 수 없습니다. 확인하지 않으면 저장되지 않습니다.',
            'Copyrighted lyrics cannot be registered without permission from the rights holder or a licensed lyrics provider. Nothing is saved without this confirmation.',
          )}
          checked={draft.rightsConfirmed}
          onChange={(rightsConfirmed) => set({ rightsConfirmed })}
          testId="lyrics-editor-confirm"
        />

        {problems.length > 0 ? (
          <Notice tone="danger" title={tx('저장하지 않았습니다 — 아래 항목을 확인하세요', 'Not saved — please check the following')} testId="lyrics-editor-problems">
            <ul className="list-disc ps-5">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {failure ? (
          <Notice tone="danger" title={failure.title} testId="lyrics-editor-error">
            {failure.detail}
          </Notice>
        ) : null}

        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          <Button variant="primary" icon="check" disabled={saving} onClick={() => void save()} data-testid="lyrics-editor-save">
            {saving ? tx('저장 중…', 'Saving…') : tx('저장', 'Save')}
          </Button>
          <Button disabled={saving} onClick={onCancel} data-testid="lyrics-editor-cancel">
            {tx('취소', 'Cancel')}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

// ---- registered lyrics ------------------------------------------------------------------------

type Editing = { id: string | null; initial: Draft };

function RegisteredLyrics({ lyrics, reload }: { lyrics: LyricsSummary[]; reload: () => Promise<void> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [saved, setSaved] = useState<LyricsDetail | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const clearMessages = () => {
    setSaved(null);
    setRemoved(null);
    setFailure(null);
  };

  const open = async (id: string) => {
    clearMessages();
    setOpening(id);
    try {
      const detail = await adminApi<LyricsDetail>(`/lyrics/${encodeURIComponent(id)}`);
      setEditing({ id, initial: draftOf(detail) });
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOpening(null);
    }
  };

  const remove = async (song: LyricsSummary) => {
    clearMessages();
    try {
      await adminApi(`/lyrics/${encodeURIComponent(song.id)}`, { method: 'DELETE' });
      setRemoved(songName(song));
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    }
    await reload();
  };

  if (editing) {
    return (
      <LyricsEditor
        key={editing.id ?? 'new'}
        initial={editing.initial}
        editingId={editing.id}
        onCancel={() => setEditing(null)}
        onSaved={(detail) => {
          setEditing(null);
          setSaved(detail);
          void reload();
        }}
      />
    );
  }

  return (
    <Panel
      title={tx('등록한 가사', 'Registered lyrics')}
      testId="lyrics-list"
      actions={
        <Button
          variant="primary"
          icon="plus"
          data-testid="lyrics-add"
          onClick={() => {
            clearMessages();
            setEditing({ id: null, initial: EMPTY_DRAFT });
          }}
        >
          {tx('새 가사 등록', 'Register lyrics')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        {saved ? (
          <Notice tone="success" title={tx('저장했습니다. 변경 이력에 기록되었습니다.', 'Saved. The change was recorded in the history.')} testId="lyrics-saved">
            <p>
              {songName(saved)} · {tx(`${saved.lineCount}줄`, `${saved.lineCount} lines`)} · {saved.synced ? tx('싱크 지원', 'timed') : tx('싱크 없음', 'no timing')}
            </p>
            {saved.warnings.length > 0 ? (
              <ul className="mt-1 list-disc ps-5" data-testid="lyrics-saved-warnings">
                {saved.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </Notice>
        ) : null}
        {removed ? (
          <Notice tone="success" testId="lyrics-removed">
            {tx(`"${removed}" 가사를 삭제했습니다. 이 가사의 발음 수정과 제안도 함께 삭제되었습니다.`, `The lyrics of "${removed}" were removed, together with their pronunciation corrections and suggestions.`)}
          </Notice>
        ) : null}
        {failure ? (
          <Notice tone="danger" testId="lyrics-list-error">
            {failure}
          </Notice>
        ) : null}

        {lyrics.length === 0 ? (
          <EmptyState
            icon="lyrics"
            title={tx('등록한 가사가 없습니다', 'No lyrics registered yet')}
            body={tx(
              '표시할 권리가 있는 가사(직접 쓴 가사, 계약한 가사, 저작권이 소멸한 가사)를 등록하면 해당 영상에서 가사가 표시됩니다.',
              'Register lyrics you may show (your own, licensed, or public domain) and they appear with the videos you name.',
            )}
            testId="lyrics-list-empty"
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {lyrics.map((song) => (
              <li key={song.id} className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="lyrics-row" data-id={song.id} data-synced={song.synced}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-semibold" data-testid="lyrics-row-title">
                      {songName(song)}
                    </p>
                    <p className="break-words text-sm text-muted">
                      {tx('출처', 'Credit')}: {song.attribution}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button icon="settings" disabled={opening !== null} data-testid="lyrics-edit" onClick={() => void open(song.id)}>
                      {opening === song.id ? tx('여는 중…', 'Opening…') : tx('수정', 'Change')}
                    </Button>
                    <ConfirmButton label={tx('삭제', 'Remove')} confirmLabel={tx('삭제 확인', 'Yes, remove')} onConfirm={() => void remove(song)} testId="lyrics-delete" />
                  </div>
                </div>
                <SongFacts song={song} />
                <p className="break-words text-sm text-muted" data-testid="lyrics-row-videos">
                  {tx('연결된 영상', 'Videos')}: {song.videoIds.length > 0 ? <span className="break-all font-mono">{song.videoIds.join(', ')}</span> : tx('없음 — 어떤 영상에도 표시되지 않습니다', 'none — not shown with any video')}
                  {song.updatedAt ? ` · ${tx('마지막 변경', 'Last change')}: ${formatDateTime(song.updatedAt, lang)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ---- built-in songs ---------------------------------------------------------------------------

function BuiltinSong({ song, reload }: { song: LyricsSummary; reload: () => Promise<void> }) {
  const tx = useTx();
  const [words, setWords] = useState<string | null>(null);
  const [loadingWords, setLoadingWords] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The video list is opened on request; a song that already has videos shows them.
  const [binding, setBinding] = useState(song.videoIds.length > 0);

  const toggleWords = async () => {
    if (words !== null) {
      setWords(null);
      return;
    }
    setLoadingWords(true);
    setFailure(null);
    try {
      setWords((await adminApi<LyricsDetail>(`/lyrics/${encodeURIComponent(song.id)}`)).lrc);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingWords(false);
    }
  };

  /** The video list of a built-in song is saved as it is edited: bind what was added, release what was removed. */
  const changeVideos = async (next: string[]) => {
    setFailure(null);
    try {
      for (const videoId of next.filter((id) => !song.videoIds.includes(id))) {
        await adminApi(`/lyrics/bindings/${encodeURIComponent(videoId)}`, { method: 'PUT', body: { lyricsId: song.id } });
      }
      for (const videoId of song.videoIds.filter((id) => !next.includes(id))) {
        await adminApi(`/lyrics/bindings/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
      }
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    }
    await reload();
  };

  return (
    <li className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="builtin-row" data-id={song.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-semibold" lang={song.language}>
            {songName(song)}
          </p>
          <p className="break-words text-sm text-muted">
            {tx('출처', 'Credit')}: {song.attribution}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button icon="link" pressed={binding} data-testid="builtin-bind-toggle" onClick={() => setBinding((value) => !value)}>
            {tx(`영상 연결 (${song.videoIds.length})`, `Videos (${song.videoIds.length})`)}
          </Button>
          <Button icon="lyrics" pressed={words !== null} disabled={loadingWords} data-testid="builtin-words-toggle" onClick={() => void toggleWords()}>
            {words !== null ? tx('가사 닫기', 'Hide the words') : tx('가사 보기', 'Show the words')}
          </Button>
        </div>
      </div>
      <SongFacts song={song} />
      {loadingWords ? <Spinner label={tx('불러오는 중…', 'Loading…')} /> : null}
      {words !== null ? (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-skin-md border border-line bg-surface-alt p-3 text-sm" lang={song.language} data-testid="builtin-words" tabIndex={0}>
          {words}
        </pre>
      ) : null}
      {binding ? (
        <VideoIdsInput
          label={tx('제목으로 인식되지 않는 영상에 연결', 'Bind to videos whose title does not name the song')}
          values={song.videoIds}
          onChange={(next) => void changeVideos(next)}
          addLabel={tx('연결', 'Bind')}
          testId="builtin-videos"
        />
      ) : null}
      {failure ? <Notice tone="danger">{failure}</Notice> : null}
    </li>
  );
}

function BuiltinSongs({ songs, reload }: { songs: LyricsSummary[]; reload: () => Promise<void> }) {
  const tx = useTx();
  return (
    <Panel title={tx('내장 가사 (저작권이 소멸한 전통곡)', 'Built-in lyrics (public-domain traditional songs)')} testId="lyrics-builtin">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          {tx(
            '영상 제목이 곡 이름과 맞으면 자동으로 표시됩니다. 내장 가사는 수정할 수 없고, 시간 정보가 없어 "싱크 미지원"으로 표시됩니다. 손으로 입력한 가사이므로 원어민 검수 전까지는 오탈자가 있을 수 있습니다.',
            'They are shown automatically when the title of a video names the song. Built-in lyrics cannot be changed and carry no timing ("sync not supported"). They were typed by hand and may contain mistakes until proofread by native speakers.',
          )}
        </p>
        <ul className={`flex flex-col gap-2 ${LIST_BOX}`}>
          {songs.map((song) => (
            <BuiltinSong key={song.id} song={song} reload={reload} />
          ))}
        </ul>
      </div>
    </Panel>
  );
}

/** §17 가사 제공자 설정 · §7 (M05): what may be shown, registered lyrics and the built-in songs. */
export function LyricsSection() {
  const tx = useTx();
  const state = useAdminData<LyricsOverview>('/lyrics');

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={tx('가사', 'Lyrics')}
        description={tx(
          '가사는 표시할 권리가 확인된 것만 보여 줍니다. 가사가 없는 곡도 재생과 예약은 그대로 동작합니다.',
          'Only lyrics the service may show are displayed. Songs without lyrics still play and can be reserved as usual.',
        )}
        actions={
          <Button icon="restart" onClick={() => void state.reload()} data-testid="lyrics-reload">
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      <Loadable state={state}>
        {(overview) => (
          <Board
            cards={[
              {
                id: 'lyrics-list',
                title: tx('등록한 가사', 'Registered lyrics'),
                value: tx(`${overview.status.operatorCount}곡`, `${overview.status.operatorCount}`),
                detail: tx('등록·수정', 'Add or change'),
                content: <RegisteredLyrics lyrics={overview.lyrics} reload={state.reload} />,
              },
              {
                id: 'lyrics-status',
                title: tx('가사 제공 업체', 'Lyrics provider'),
                value: overview.status.licensedProvider.configured ? tx('연결됨', 'Connected') : tx('연결 안 됨', 'Not connected'),
                tone: overview.status.licensedProvider.configured ? 'success' : 'warning',
                content: (
                  <Panel title={tx('가사 제공 상태', 'Where lyrics come from')} testId="lyrics-status">
              <div className="flex flex-col gap-3 p-4">
                {overview.status.licensedProvider.configured ? (
                  <div data-testid="lyrics-provider-connected" data-enabled={overview.status.licensedProvider.enabled}>
                    <Notice
                      tone={overview.status.licensedProvider.enabled ? 'success' : 'info'}
                      quiet
                      title={
                        overview.status.licensedProvider.enabled
                          ? tx(`가사 제공 업체: ${overview.status.licensedProvider.name} — 연결됨`, `Lyrics provider: ${overview.status.licensedProvider.name} — connected`)
                          : tx(`가사 제공 업체: ${overview.status.licensedProvider.name} — 연결됨, 꺼 둠`, `Lyrics provider: ${overview.status.licensedProvider.name} — connected, switched off`)
                      }
                    >
                      {tx(
                        '직접 등록한 가사가 없는 곡은 이 업체에 가사를 묻습니다. 업체의 가사와 그 발음 표기는 서버 메모리에만 잠시 두며 DB에 저장하지 않습니다.',
                        'Songs without lyrics of your own are looked up at this provider. Its lyrics and their pronunciation are only held in memory for a while and never stored in the database.',
                      )}
                    </Notice>
                  </div>
                ) : (
                  <Notice tone="warning" quiet title={tx('상용 곡 가사 제공 업체: 연결 안 됨 (외부 서비스 설정 필요)', 'Lyrics provider for commercial songs: not connected (external service setup needed)')} testId="lyrics-provider-missing">
                    {tx(
                      '대부분의 대중가요 가사는 저작권이 있어 정식 가사 제공 업체와의 계약이 필요합니다. 계약 전에는 아래에서 직접 등록한 가사와 내장 전통곡 가사만 표시되며, 그 밖의 곡은 "가사 없음"으로 안내됩니다.',
                      'Lyrics of most popular songs are copyrighted and need a contract with a licensed lyrics provider. Until then only the lyrics registered below and the built-in traditional songs are shown; every other song says "no lyrics".',
                    )}
                  </Notice>
                )}
                <Facts
                  items={[
                    { label: tx('등록한 가사', 'Registered lyrics'), value: tx(`${overview.status.operatorCount}곡`, `${overview.status.operatorCount}`), testId: 'lyrics-count' },
                    { label: tx('내장 전통곡 가사', 'Built-in traditional songs'), value: tx(`${overview.status.builtin.songs.length}곡`, `${overview.status.builtin.songs.length}`), testId: 'lyrics-builtin-count' },
                  ]}
                />
              </div>
            </Panel>
                ),
              },
              {
                id: 'lyrics-builtin',
                title: tx('내장 전통곡', 'Built-in songs'),
                value: tx(`${overview.status.builtin.songs.length}곡`, `${overview.status.builtin.songs.length}`),
                content: <BuiltinSongs songs={overview.status.builtin.songs} reload={state.reload} />,
              },
              {
                id: 'lyrics-config',
                title: tx('가사 설정', 'Lyrics settings'),
                value: tx('설정', 'Settings'),
                content: (
                  <SettingCard settingKey="lyrics.config">
              {({ draft, patch }) => (
                <div className="flex flex-col gap-3">
                  <Switch
                    label={tx('내장 전통곡 가사 사용', 'Use the built-in traditional songs')}
                    description={tx('끄면 내장 전통곡 가사를 표시하지 않습니다.', 'When off, the built-in traditional songs are not shown.')}
                    checked={draft.builtinEnabled}
                    onChange={(builtinEnabled) => patch({ builtinEnabled })}
                    testId="lyrics-builtin-enabled"
                  />
                  {overview.status.licensedProvider.configured ? (
                    <Switch
                      label={tx('가사 제공 업체 사용', 'Use the lyrics provider')}
                      description={tx('끄면 업체에 가사를 묻지 않습니다. 직접 등록한 가사와 내장 가사는 그대로 표시됩니다.', 'When off, the provider is not asked. Your own lyrics and the built-in songs are still shown.')}
                      checked={draft.providerEnabled}
                      onChange={(providerEnabled) => patch({ providerEnabled })}
                      testId="lyrics-provider-enabled"
                    />
                  ) : null}
                </div>
              )}
            </SettingCard>
                ),
              },
            ]}
          />
        )}
      </Loadable>
    </div>
  );
}
