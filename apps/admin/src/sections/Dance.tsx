'use client';

import { useMemo, useState } from 'react';
import { CHARACTERS } from '@gk/dance-characters';
import { CHOREOGRAPHY_LIMITS, MOVES, PUBLISH_SCORE, coverageOf, coveredShare, parseChoreography, type Choreography, type ChoreographyCoverage, type ChoreographyIssue } from '@gk/dance-coach';
import { VIDEO_ID_PATTERN, isAppError } from '@gk/shared-types';
import { Badge, Button, EmptyState, Notice, Panel, Switch } from '@gk/ui';
import { CheckboxRow, ConfirmButton, NumberInput, SelectInput, TextInput, VideoIdsInput } from '@/components/fields';
import { Facts, Group, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { SettingCard } from '@/components/SettingCard';
import { adminApi } from '@/lib/api';
import { DanceLearn } from './DanceLearn';
import { LearnSettings } from './dance/LearnSettings';
import { SecondReaderCard } from './dance/SecondReaderCard';
import { formatDateTime, useAdminLang, useTx, type Tx } from '@/lib/tx';

/** Same shapes as the server's dance service (apps/server/src/services/dance.ts). */
interface ChoreographySummary {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  sections: number;
  customMoves: number;
  coverage: ChoreographyCoverage;
  covered: number;
  rightsNote: string;
  videoIds: string[];
  updatedAt: string;
}

interface ChoreographyDetail extends ChoreographySummary {
  document: Choreography;
}

interface BlockedVideo {
  videoId: string;
  note: string;
  createdAt: string;
}

interface DanceOverview {
  choreographies: ChoreographySummary[];
  blocked: BlockedVideo[];
}

const CHARACTER_NAMES: Record<string, [string, string]> = {
  basic: ['세야 (대체용)', 'Seya (fallback)'],
  idol: ['베이르', 'Veyr'],
  robot: ['타비', 'Tavi'],
  ninja: ['오넬', 'Onel'],
  animal: ['나이라', 'Nyra'],
};
const characterName = (id: string, tx: Tx) => (CHARACTER_NAMES[id] ? tx(CHARACTER_NAMES[id][0], CHARACTER_NAMES[id][1]) : id);

const COVERAGE: Record<ChoreographyCoverage, [string, string]> = {
  full: ['전체 안무 지원', 'Full choreography'],
  partial: ['일부 구간 지원', 'Part of the song'],
};

const songName = (song: { title: string; artist: string }) => (song.artist ? `${song.title} — ${song.artist}` : song.title);

/** A starting point the operator can change: two parts made of library moves. */
const EXAMPLE_DOCUMENT = {
  bpm: 100,
  firstBeatSec: 0,
  durationSec: 60,
  sections: [
    { name: 'Verse', startBeat: 0, moves: { easy: ['sway-clap', 'sway-clap', 'arms-up-down', 'arms-up-down'], medium: ['step-touch', 'step-touch', 'reach-step', 'reach-step'], hard: ['step-turn', 'step-touch', 'jump-reach', 'reach-step'] } },
    { name: 'Chorus', startBeat: 16, moves: { easy: ['side-point', 'side-point', 'heart-sway', 'heart-sway'], medium: ['diagonal-point', 'diagonal-point', 'hip-pop', 'hip-pop'], hard: ['spin-point', 'diagonal-point', 'run-pose', 'hip-pop'] } },
  ],
  customMoves: [],
};

type DocumentCheck = { state: 'empty' } | { state: 'syntax'; message: string } | { state: 'invalid'; issues: ChoreographyIssue[] } | { state: 'ok'; value: Choreography };

function checkDocument(text: string): DocumentCheck {
  if (text.trim() === '') return { state: 'empty' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    return { state: 'syntax', message: cause instanceof Error ? cause.message : String(cause) };
  }
  const parsed = parseChoreography(raw);
  return parsed.ok ? { state: 'ok', value: parsed.value } : { state: 'invalid', issues: parsed.issues };
}

function explain(cause: unknown, tx: Tx): { title: string; detail: string } {
  const detail = cause instanceof Error ? cause.message : String(cause);
  if (isAppError(cause)) {
    const issues = Array.isArray(cause.details) ? (cause.details as Array<{ path?: string; message?: string }>).map((issue) => `${issue.path ?? ''}: ${issue.message ?? ''}`).join(' · ') : '';
    if (cause.code === 'DANCE_RIGHTS_REQUIRED') return { title: tx('안무를 쓸 권리가 확인되지 않아 저장하지 않았습니다', 'Not saved: the right to use this choreography is not confirmed'), detail };
    if (cause.code === 'DANCE_INVALID_CHOREOGRAPHY') return { title: tx('안무 데이터에 문제가 있어 저장하지 않았습니다', 'Not saved: the choreography data is not valid'), detail: issues || detail };
    if (cause.code === 'DANCE_VIDEO_TAKEN') return { title: tx('이미 다른 안무에 연결된 영상이 있어 저장하지 않았습니다', 'Not saved: a video already belongs to other choreography'), detail };
    if (cause.code === 'VALIDATION_FAILED') return { title: tx('입력값에 문제가 있어 저장하지 않았습니다', 'Not saved: some of the input is not valid'), detail: issues || detail };
  }
  return { title: tx('저장하지 못했습니다', 'Could not save'), detail };
}

// ---- editor -----------------------------------------------------------------------------------

interface Draft {
  title: string;
  artist: string;
  document: string;
  rightsNote: string;
  videoIds: string[];
  rightsConfirmed: boolean;
}

const EMPTY_DRAFT: Draft = { title: '', artist: '', document: '', rightsNote: '', videoIds: [], rightsConfirmed: false };

function MoveLibrary() {
  const tx = useTx();
  const moves = [...MOVES.values()].filter((move) => move.level > 0);
  return (
    <details className="rounded-skin-md border border-line p-3" data-testid="dance-move-library">
      <summary className="cursor-pointer font-semibold">{tx(`동작 라이브러리 (${moves.length}개)`, `Move library (${moves.length} moves)`)}</summary>
      <p className="mt-2 text-sm text-muted">
        {tx(
          '구간의 동작 목록에 아래 이름을 적습니다. 이름 뒤에 @m 을 붙이면 좌우를 바꾼 동작입니다 (예: side-point@m). 곡에만 쓰는 동작은 customMoves 에 같은 형식으로 추가합니다.',
          'Write these names in the move lists of a part. Add @m for the mirrored move (for example side-point@m). Moves of one song go into customMoves in the same format.',
        )}
      </p>
      <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {moves.map((move) => (
          <li key={move.id} className="flex items-center justify-between gap-2 rounded-skin-sm bg-surface-alt px-2 py-1" data-testid="dance-library-move" data-id={move.id}>
            <code className="break-all">{move.id}</code>
            <span className="shrink-0 text-muted">
              {tx(`${move.beats}박 · ${['', '쉬움', '중간', '고난이도'][move.level]}`, `${move.beats} beats · ${['', 'easy', 'medium', 'hard'][move.level]}`)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Register or change choreography. Mounted only while open, so it always starts from `initial`. */
function ChoreographyEditor({ initial, editingId, onSaved, onCancel }: { initial: Draft; editingId: string | null; onSaved: (saved: ChoreographyDetail) => void; onCancel: () => void }) {
  const tx = useTx();
  const [draft, setDraft] = useState<Draft>(initial);
  const [problems, setProblems] = useState<string[]>([]);
  const [failure, setFailure] = useState<{ title: string; detail: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (partial: Partial<Draft>) => setDraft((current) => ({ ...current, ...partial }));
  const checked = useMemo(() => checkDocument(draft.document), [draft.document]);

  const check = (): string[] => {
    const found: string[] = [];
    if (draft.title.trim() === '') found.push(tx('곡 제목을 입력하세요.', 'Enter the song title.'));
    if (checked.state === 'empty') found.push(tx('안무 데이터를 입력하세요.', 'Enter the choreography data.'));
    else if (checked.state !== 'ok') found.push(tx('안무 데이터의 문제를 먼저 고치세요 (아래 검사 결과 참고).', 'Fix the problems in the choreography data first (see the check below).'));
    if (draft.videoIds.length === 0) found.push(tx('이 안무를 쓸 YouTube 영상을 하나 이상 연결하세요.', 'Name at least one YouTube video this choreography belongs to.'));
    if (draft.rightsNote.trim().length < 3) found.push(tx('안무를 쓸 수 있는 근거(자체 제작, 계약 등)를 적으세요.', 'Say why this choreography may be used (own work, contract …).'));
    if (!draft.rightsConfirmed) found.push(tx('안무를 쓸 권리가 있음을 확인(체크)해야 저장할 수 있습니다.', 'Tick the confirmation that the service may use this choreography.'));
    return found;
  };

  const save = async () => {
    setFailure(null);
    const found = check();
    setProblems(found);
    if (found.length > 0 || checked.state !== 'ok') return;
    setSaving(true);
    try {
      const body = { title: draft.title, artist: draft.artist, document: checked.value, rightsNote: draft.rightsNote, rightsConfirmed: draft.rightsConfirmed, videoIds: draft.videoIds };
      const saved = editingId
        ? await adminApi<ChoreographyDetail>(`/dance/choreographies/${encodeURIComponent(editingId)}`, { method: 'PUT', body })
        : await adminApi<ChoreographyDetail>('/dance/choreographies', { method: 'POST', body });
      onSaved(saved);
    } catch (cause) {
      setFailure(explain(cause, tx));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title={editingId ? tx('안무 수정', 'Change choreography') : tx('새 안무 등록', 'Register choreography')} testId="dance-editor">
      <div className="flex flex-col gap-4 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <TextInput label={tx('곡 제목', 'Song title')} value={draft.title} onChange={(title) => set({ title })} maxLength={200} testId="dance-editor-title" />
          <TextInput label={tx('가수 (선택)', 'Artist (optional)')} value={draft.artist} onChange={(artist) => set({ artist })} maxLength={200} testId="dance-editor-artist" />
        </div>

        <TextInput
          label={tx('안무 데이터 (JSON)', 'Choreography data (JSON)')}
          hint={tx(
            `bpm: 곡의 템포 (${CHOREOGRAPHY_LIMITS.bpmMin}–${CHOREOGRAPHY_LIMITS.bpmMax}) · firstBeatSec: 영상에서 첫 박자가 나오는 시각(초) · durationSec: 곡 길이(초) · sections: 구간 목록 — 이름, 시작 박자, 난이도별 동작 목록(세 난이도의 박자 수가 같아야 합니다).`,
            `bpm: tempo of the song (${CHOREOGRAPHY_LIMITS.bpmMin}–${CHOREOGRAPHY_LIMITS.bpmMax}) · firstBeatSec: where the first beat is in the video (seconds) · durationSec: length of the song (seconds) · sections: the parts — name, first beat, and the moves for each difficulty (all three fill the same number of beats).`,
          )}
          value={draft.document}
          onChange={(document) => set({ document })}
          multiline
          rows={16}
          mono
          maxLength={500_000}
          testId="dance-editor-document"
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon="plus" data-testid="dance-editor-example" disabled={draft.document.trim() !== ''} onClick={() => set({ document: JSON.stringify(EXAMPLE_DOCUMENT, null, 2) })}>
            {tx('예시 넣기', 'Insert an example')}
          </Button>
        </div>
        {checked.state === 'empty' ? null : checked.state === 'ok' ? (
          <Notice tone="info" testId="dance-editor-check">
            <p data-testid="dance-editor-check-summary" data-state="ok" data-coverage={coverageOf(checked.value)} data-sections={checked.value.sections.length}>
              {tx(
                `문제 없음 · 구간 ${checked.value.sections.length}개 · ${checked.value.bpm} BPM · 곡의 ${Math.round(coveredShare(checked.value) * 100)}% — ${COVERAGE[coverageOf(checked.value)][0]}`,
                `No problems · ${checked.value.sections.length} parts · ${checked.value.bpm} BPM · ${Math.round(coveredShare(checked.value) * 100)}% of the song — ${COVERAGE[coverageOf(checked.value)][1]}`,
              )}
            </p>
          </Notice>
        ) : (
          <Notice tone="danger" title={tx('안무 데이터에 문제가 있습니다', 'The choreography data has problems')} testId="dance-editor-check">
            <ul className="list-disc ps-5" data-testid="dance-editor-issues" data-state={checked.state}>
              {checked.state === 'syntax' ? (
                <li>
                  {tx('JSON 형식이 아닙니다', 'Not valid JSON')}: {checked.message}
                </li>
              ) : (
                checked.issues.slice(0, 30).map((issue) => (
                  <li key={`${issue.path}:${issue.message}`}>
                    <code>{issue.path || '(document)'}</code> — {issue.message}
                  </li>
                ))
              )}
            </ul>
          </Notice>
        )}
        <MoveLibrary />

        <VideoIdsInput
          label={tx('이 안무를 쓸 YouTube 영상', 'YouTube videos this choreography belongs to')}
          hint={tx('안무의 박자는 영상마다 다르므로, 박자를 맞춘 영상을 연결하세요. 영상 하나에는 안무 하나만 연결됩니다.', 'The beats fit one recording, so name the videos they were set for. A video has one choreography.')}
          values={draft.videoIds}
          onChange={(videoIds) => set({ videoIds })}
          testId="dance-editor-videos"
        />
        <TextInput
          label={tx('사용 근거', 'Why this choreography may be used')}
          hint={tx('예: 자체 제작, 안무가와 계약 (계약 번호)', 'For example: own work, contract with the choreographer (reference)')}
          value={draft.rightsNote}
          onChange={(rightsNote) => set({ rightsNote })}
          maxLength={300}
          testId="dance-editor-rights"
        />
        <CheckboxRow
          label={tx('이 안무를 서비스에서 쓸 권리가 있음을 확인합니다.', 'I confirm that the service may use this choreography.')}
          hint={tx(
            '다른 사람이 만든 안무는 권리자의 허락 없이 등록할 수 없습니다. 영상에서 동작을 추출한 데이터도 등록할 수 없습니다. 확인하지 않으면 저장되지 않습니다.',
            'Choreography made by someone else cannot be registered without their permission, and neither can data extracted from a video. Nothing is saved without this confirmation.',
          )}
          checked={draft.rightsConfirmed}
          onChange={(rightsConfirmed) => set({ rightsConfirmed })}
          testId="dance-editor-confirm"
        />

        {problems.length > 0 ? (
          <Notice tone="danger" title={tx('저장하지 않았습니다 — 아래 항목을 확인하세요', 'Not saved — please check the following')} testId="dance-editor-problems">
            <ul className="list-disc ps-5">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {failure ? (
          <Notice tone="danger" title={failure.title} testId="dance-editor-error">
            {failure.detail}
          </Notice>
        ) : null}

        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          <Button variant="primary" icon="check" disabled={saving} onClick={() => void save()} data-testid="dance-editor-save">
            {saving ? tx('저장 중…', 'Saving…') : tx('저장', 'Save')}
          </Button>
          <Button disabled={saving} onClick={onCancel} data-testid="dance-editor-cancel">
            {tx('취소', 'Cancel')}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

// ---- registered choreography ------------------------------------------------------------------

type Editing = { id: string | null; initial: Draft };

function Choreographies({ items, reload }: { items: ChoreographySummary[]; reload: () => Promise<void> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const open = async (id: string) => {
    setMessage(null);
    try {
      const detail = await adminApi<ChoreographyDetail>(`/dance/choreographies/${encodeURIComponent(id)}`);
      setEditing({
        id,
        // Confirmed again with every change: the statement belongs to the data being saved now.
        initial: { title: detail.title, artist: detail.artist, document: JSON.stringify(detail.document, null, 2), rightsNote: detail.rightsNote, videoIds: detail.videoIds, rightsConfirmed: false },
      });
    } catch (cause) {
      setMessage({ tone: 'danger', text: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  const remove = async (item: ChoreographySummary) => {
    try {
      await adminApi(`/dance/choreographies/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      setMessage({ tone: 'success', text: tx(`"${songName(item)}" 안무를 삭제했습니다. 이 곡은 이제 기본 연습 동작을 보여 줍니다.`, `The choreography of "${songName(item)}" was removed. The song now shows the basic practice moves.`) });
    } catch (cause) {
      setMessage({ tone: 'danger', text: cause instanceof Error ? cause.message : String(cause) });
    }
    await reload();
  };

  if (editing) {
    return (
      <ChoreographyEditor
        key={editing.id ?? 'new'}
        initial={editing.initial}
        editingId={editing.id}
        onCancel={() => setEditing(null)}
        onSaved={(saved) => {
          setEditing(null);
          setMessage({ tone: 'success', text: tx(`"${songName(saved)}" 안무를 저장했습니다. 변경 이력에 기록되었습니다.`, `Saved the choreography of "${songName(saved)}". The change was recorded in the history.`) });
          void reload();
        }}
      />
    );
  }

  return (
    <Panel
      title={tx('등록한 안무', 'Registered choreography')}
      testId="dance-list"
      actions={
        <Button
          variant="primary"
          icon="plus"
          data-testid="dance-add"
          onClick={() => {
            setMessage(null);
            setEditing({ id: null, initial: EMPTY_DRAFT });
          }}
        >
          {tx('새 안무 등록', 'Register choreography')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        {message ? (
          <Notice tone={message.tone} testId={message.tone === 'success' ? 'dance-saved' : 'dance-list-error'}>
            {message.text}
          </Notice>
        ) : null}
        {items.length === 0 ? (
          <EmptyState
            icon="dance"
            title={tx('등록한 안무가 없습니다', 'No choreography registered yet')}
            body={tx(
              '사용 권리가 있는 안무(자체 제작 또는 계약)를 등록하면 연결한 영상에서 그 안무를 보여 줍니다. 등록하지 않은 곡은 기본 연습 동작을 보여 줍니다.',
              'Register choreography you may use (your own or under contract) and the videos you name show it. Other songs show the basic practice moves.',
            )}
            testId="dance-list-empty"
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="dance-row" data-id={item.id} data-coverage={item.coverage}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-semibold" data-testid="dance-row-title">
                      {songName(item)}
                    </p>
                    <p className="break-words text-sm text-muted">
                      {tx('사용 근거', 'Basis')}: {item.rightsNote} · {tx('수정', 'Changed')}: {formatDateTime(item.updatedAt, lang)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" icon="settings" data-testid="dance-row-edit" onClick={() => void open(item.id)}>
                      {tx('수정', 'Change')}
                    </Button>
                    <ConfirmButton label={tx('삭제', 'Remove')} confirmLabel={tx('정말 삭제', 'Really remove')} onConfirm={() => remove(item)} testId="dance-row-remove" />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={item.coverage === 'full' ? 'success' : 'warning'}>{tx(COVERAGE[item.coverage][0], COVERAGE[item.coverage][1])}</Badge>
                  <Badge>{tx(`곡의 ${Math.round(item.covered * 100)}%`, `${Math.round(item.covered * 100)}% of the song`)}</Badge>
                  <Badge>{item.bpm} BPM</Badge>
                  <Badge>{tx(`구간 ${item.sections}개`, `${item.sections} parts`)}</Badge>
                  {item.customMoves > 0 ? <Badge>{tx(`곡 전용 동작 ${item.customMoves}개`, `${item.customMoves} own moves`)}</Badge> : null}
                  {item.videoIds.map((videoId) => (
                    <Badge key={videoId} tone="primary">
                      <code data-testid="dance-row-video">{videoId}</code>
                    </Badge>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ---- videos with the coach switched off -------------------------------------------------------

function BlockedVideos({ blocked, reload }: { blocked: BlockedVideo[]; reload: () => Promise<void> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [videoId, setVideoId] = useState('');
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const valid = VIDEO_ID_PATTERN.test(videoId.trim());
  const run = async (action: () => Promise<unknown>) => {
    setFailure(null);
    try {
      await action();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    }
    await reload();
  };

  return (
    <Panel title={tx('댄스 코치를 끈 영상', 'Videos with Dance Coach switched off')} testId="dance-blocked">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          {tx(
            '여기에 넣은 영상은 "안무 미지원"으로 표시되고 캐릭터가 나오지 않습니다. 노래방 기능은 그대로 동작합니다.',
            'A video listed here shows "not supported" and no character. Noraebang itself keeps working.',
          )}
        </p>
        <div className="grid items-end gap-3 md:grid-cols-[1fr_2fr_auto]">
          <TextInput label={tx('YouTube 영상 ID', 'YouTube video id')} value={videoId} onChange={setVideoId} maxLength={64} mono testId="dance-block-id" />
          <TextInput label={tx('메모 (선택)', 'Note (optional)')} value={note} onChange={setNote} maxLength={200} testId="dance-block-note" />
          <Button
            icon="plus"
            disabled={!valid}
            data-testid="dance-block-add"
            onClick={() =>
              void run(async () => {
                await adminApi(`/dance/blocked/${encodeURIComponent(videoId.trim())}`, { method: 'PUT', body: { note } });
                setVideoId('');
                setNote('');
              })
            }
          >
            {tx('끄기', 'Switch off')}
          </Button>
        </div>
        {failure ? (
          <Notice tone="danger" testId="dance-blocked-error">
            {failure}
          </Notice>
        ) : null}
        {blocked.length === 0 ? (
          <p className="text-sm text-muted" data-testid="dance-blocked-empty">
            {tx('댄스 코치를 끈 영상이 없습니다.', 'No video has Dance Coach switched off.')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {blocked.map((entry) => (
              <li key={entry.videoId} className="flex flex-wrap items-center justify-between gap-2 rounded-skin-md border border-line p-3" data-testid="dance-blocked-row" data-id={entry.videoId}>
                <p className="min-w-0 break-words">
                  <code>{entry.videoId}</code>
                  {entry.note ? ` — ${entry.note}` : ''} <span className="text-sm text-muted">({formatDateTime(entry.createdAt, lang)})</span>
                </p>
                <Button size="sm" data-testid="dance-blocked-remove" onClick={() => void run(() => adminApi(`/dance/blocked/${encodeURIComponent(entry.videoId)}`, { method: 'DELETE' }))}>
                  {tx('다시 켜기', 'Switch back on')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

// ---- section ----------------------------------------------------------------------------------

/**
 * Two menus on one screen, so that a scan goes on when switching between them: 안무영상검수 (which videos
 * are used, which song each belongs to) and 댄스모션검수 (their moves read, checked and published).
 * M12 / M13 — choreography data and characters (work order §17 "안무 데이터 관리", "캐릭터 관리").
 */
export function DanceSection({ sectionId }: { sectionId: string }) {
  const tx = useTx();
  const state = useAdminData<DanceOverview>('/dance');

  // D-122: the settings in the order of the work: finding and learning, publishing, what visitors
  // see, and the hand-made choreography kept for the difficulty levels.
  const group = (n: number, title: string, hint: string, testId: string) => (
    <h3 className="flex flex-col gap-0.5 border-b border-line pb-2" data-testid={testId}>
      <span className="font-display text-lg font-bold">
        {n}. {title}
      </span>
      <span className="text-sm font-normal text-muted">{hint}</span>
    </h3>
  );
  const settings = (
    <div className="grid items-start gap-6 xl:grid-cols-2" data-testid="dance-settings">
      <div className="flex flex-col gap-4">
      {group(1, tx('자동으로 찾고 익히기', 'Finding and learning'), tx('어떤 영상을 찾아 익힐지, 곡 이름을 어떻게 맞출지 정합니다. 채널은 안무영상검수에서 등록하고 뺍니다.', 'Which videos are looked for and learned, and how song names are matched. Channels are registered and removed in Dance video review.'), 'dance-settings-learn')}
      <LearnSettings />
      <SecondReaderCard />
      {group(2, tx('공개 기준', 'Publishing'), tx('바꿀 수 없는 규칙입니다.', 'Fixed rules.'), 'dance-settings-publish')}
      <ul className="flex list-disc flex-col gap-1 ps-5 text-sm" data-testid="dance-publish-rules">
        <li>{tx(`품질 ${PUBLISH_SCORE}점 이상인 안무만 공개할 수 있습니다. 손님 화면에 "댄스코치 스킬 N점"으로 보입니다.`, `Only dances scoring ${PUBLISH_SCORE} or more can be shown; visitors see "Dance Coach skill N".`)}</li>
        <li>{tx('노래방 영상과 시작 시간을 맞춘 뒤 "완료 · 손님에게 공개"를 눌러야 공개됩니다. 소리로 확실히 맞춘 곡은 자동으로 공개됩니다.', 'Shown once its start is matched to the noraebang video and "Done · show to visitors" is pressed; a start found surely from the sound is shown by itself.')}</li>
        <li>{tx('다른 채널 영상과 동작이 같으면 "검증됨"이 붙습니다.', 'A dance another channel agrees with is marked "Verified".')}</li>
      </ul>
      </div>
      <div className="flex flex-col gap-4">
      {group(3, tx('손님 화면', "Visitors' screen"), tx('손님 댄스 코치의 캐릭터와 화면입니다.', "The visitors' coach: characters and view."), 'dance-settings-visitors')}
      <SettingCard settingKey="dance.config">
        {({ draft, patch }) => (
          <div className="flex flex-col gap-4">
            <Group title={tx('캐릭터', 'Characters')} hint={tx('끈 캐릭터는 사용자에게 보이지 않습니다. 세야는 대체용이라 끌 수 없습니다.', 'A character that is off is not offered. Seya is the fallback and cannot be switched off.')} testId="dance-characters">
              <div className="grid gap-2 sm:grid-cols-2">
                {CHARACTERS.map((character) => (
                  <CheckboxRow
                    key={character.id}
                    label={characterName(character.id, tx)}
                    checked={character.id === 'basic' || draft.characters.enabled.includes(character.id)}
                    onChange={(on) => {
                      if (character.id === 'basic') return;
                      const enabled = CHARACTERS.map((entry) => entry.id).filter((id) => id === 'basic' || (id === character.id ? on : draft.characters.enabled.includes(id)));
                      patch({ characters: { enabled, defaultId: enabled.includes(draft.characters.defaultId) ? draft.characters.defaultId : 'basic' } });
                    }}
                    testId={`dance-character-${character.id}`}
                  />
                ))}
              </div>
              <SelectInput
                label={tx('처음 보여 줄 캐릭터', 'Character shown first')}
                hint={tx('사용자가 캐릭터를 고르기 전에 보이는 캐릭터입니다.', 'Shown until a dancer chooses one.')}
                value={draft.characters.defaultId}
                onChange={(defaultId) => patch({ characters: { ...draft.characters, defaultId } })}
                options={draft.characters.enabled.map((id) => ({ value: id, label: characterName(id, tx) }))}
                testId="dance-character-default"
              />
            </Group>
            <Switch
              label={tx('익힌 안무가 있는 곡만 댄스 코치 쓰기', 'Dance Coach only for songs with learned choreography')}
              description={tx(
                '켜면 사용자 화면의 댄스 코치는 안무 영상에서 익힌 원래 안무만 춥니다. 익히지 않은 곡은 "아직 익힌 안무가 없어요"로 표시되고, 기본 연습 동작과 직접 등록한 안무는 쓰지 않습니다.',
                'When on, Dance Coach dances only the original choreography learned from dance videos. Other songs say that nothing was learned yet; basic practice moves and registered choreography are not used.',
              )}
              checked={draft.learnedOnly}
              onChange={(learnedOnly) => patch({ learnedOnly })}
              testId="dance-learned-only"
            />
            <Switch
              label={tx('안무가 없는 곡에 기본 연습 동작 보여 주기', 'Basic practice moves for songs without choreography')}
              description={tx('끄면 안무를 등록하지 않은 곡은 "안무 미지원"으로 표시됩니다.', 'When off, songs without registered choreography show "not supported".')}
              checked={draft.basicPractice}
              onChange={(basicPractice) => patch({ basicPractice })}
              testId="dance-basic-practice"
            />
            <NumberInput
              label={tx('기본 연습 동작의 처음 템포 (BPM)', 'Starting tempo of the practice moves (BPM)')}
              hint={tx('사용자가 곡의 박자에 맞추기 전에 쓰는 값입니다.', 'Used until the dancer sets the tempo of the song.')}
              value={draft.defaultBpm}
              onChange={(defaultBpm) => patch({ defaultBpm })}
              min={40}
              max={240}
              testId="dance-default-bpm"
            />
            <Switch
              label={tx('3D 캐릭터 사용', 'Use 3D characters')}
              description={tx('끄면 모든 기기에서 단순한 2D 화면으로 보여 줍니다. 3D를 쓸 수 없는 기기는 켜져 있어도 자동으로 2D로 바뀝니다.', 'When off, every device gets the simple 2D view. Devices without 3D switch to 2D by themselves.')}
              checked={draft.prefer3d}
              onChange={(prefer3d) => patch({ prefer3d })}
              testId="dance-prefer-3d"
            />
            <TextInput
              label={tx('카메라 분석 모델 파일 경로 (선택)', 'Path of the camera analysis model (optional)')}
              hint={tx(
                '비워 두면 모델 배포처(Google)의 공개 주소에서 받습니다. 이 서버에 파일을 올려 두었다면 그 경로를 적으세요 (예: /pose/pose_landmarker_lite.task). 다른 사이트 주소는 쓸 수 없습니다.',
                "Empty: the model is loaded from its publisher's public address (Google). If you host the file on this server, give its path (for example /pose/pose_landmarker_lite.task). Other sites are not accepted.",
              )}
              value={draft.cameraModelPath}
              onChange={(cameraModelPath) => patch({ cameraModelPath })}
              maxLength={200}
              mono
              testId="dance-camera-model"
            />
          </div>
        )}
      </SettingCard>
      {group(4, tx('손으로 만든 안무 (상·중·하)', 'Hand-made choreography (easy, medium, hard)'), tx('난이도별로 나중에 쓸 안무입니다. 익힌 안무와 따로 둡니다.', 'Kept for the difficulty levels, apart from the learned dances.'), 'dance-settings-handmade')}
      <Loadable state={state}>
        {(overview) => (
          <>
            <Facts
              items={[
                { label: tx('등록한 안무', 'Registered choreography'), value: overview.choreographies.length, testId: 'dance-count' },
                { label: tx('연결된 영상', 'Linked videos'), value: overview.choreographies.reduce((sum, item) => sum + item.videoIds.length, 0) },
                { label: tx('댄스 코치를 끈 영상', 'Videos switched off'), value: overview.blocked.length, testId: 'dance-blocked-count' },
              ]}
            />
            {/* Kept for the difficulty levels (상·중·하) the operator will use later. */}
            <Choreographies items={overview.choreographies} reload={state.reload} />
            <BlockedVideos blocked={overview.blocked} reload={state.reload} />
          </>
        )}
      </Loadable>
      </div>
    </div>
  );

  const videos = sectionId === 'dance-inbox';
  return (
    <div className="flex flex-col gap-4" data-testid={`section-${sectionId}`}>
      {videos ? (
        <SectionHeader
          title={tx('채널·링크로 모은 영상', 'From channels and links')}
          description={tx(
            '등록한 채널이나 링크에서 가져온 영상의 노래를 찾습니다. 노래를 찾은 영상은 "노래와 짝짓기"에서 "안무 영상 자동으로 찾기"를 누르면 길이를 확인해 그 노래로 옮겨집니다.',
            'Finds the song of videos from registered channels and links. Those with their song found move to "Match to songs", their length checked, when "Find dance videos" is pressed there.',
          )}
        />
      ) : (
        <SectionHeader
          title={tx('댄스모션검수', 'Dance motion review')}
          description={tx(
            '안무영상검수에서 확인한 영상의 춤 동작을 읽어 데이터로 만듭니다. 손님이 휴대폰 카메라 앞에서 춤추면 이 데이터와 비교해 점수를 냅니다. 급하면 아래 칸에 링크를 붙여 넣어 바로 읽을 수도 있습니다. 영상은 공식 플레이어로만 재생하고 화면 공유로 동작만 읽습니다(D-100).',
            'Reads the moves of the videos checked in Dance video review and stores them as data; visitors who dance in front of their phone camera are scored against it. Links pasted below are read at once. Videos play only in the official player and only the moves are read through screen sharing (D-100).',
          )}
        />
      )}
      {videos ? null : (
        <a href="#/dance-inbox" className="gk-focusable inline-flex min-h-11 items-center self-start text-sm text-muted underline" data-testid="dance-inbox-link">
          {tx('등록한 채널과 모은 영상 보기 (보관)', 'Registered channels and collected videos (kept)')}
        </a>
      )}
      <DanceLearn part={videos ? 'videos' : 'motion'} settings={settings} />
    </div>
  );
}
