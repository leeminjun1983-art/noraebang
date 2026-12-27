'use client';

import { PUBLISH_SCORE } from '@gk/dance-coach';
import { useState } from 'react';
import { Button, Notice, Switch } from '@gk/ui';
import { TextInput } from '@/components/fields';
import { adminApi } from '@/lib/api';
import { useTx } from '@/lib/tx';
import { useSetting } from '@/lib/useSetting';

/** D-103, D-111 — the singers learned first and other spellings of names (setting `dance.learn`). */
export function LearnSettings() {
  const tx = useTx();
  const artists = useSetting('dance.learn');
  const [artistText, setArtistText] = useState<string | null>(null);
  const artistDraft = artistText ?? (artists.meta?.value.priorityArtists ?? []).join(', ');
  // Names written in more than one script, one group a line ("빅뱅 = BIGBANG"): a dance video titled in Latin letters finds a Hangul noraebang song.
  const [aliasText, setAliasText] = useState<string | null>(null);
  const aliasDraft = aliasText ?? (artists.meta?.value.nameAliases ?? []).join('\n');
  const [failed, setFailed] = useState(false);
  const [songsText, setSongsText] = useState<string | null>(null);

  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="learn-artists" aria-labelledby="learn-artists-title">
      <h3 id="learn-artists-title" className="font-display text-lg font-bold">
        {tx('자동 스캔과 영상 찾기', 'Automatic scan and finding videos')}
      </h3>
      <p className="text-sm text-muted">{tx('자동 스캔이 어떤 영상을 찾을지 정합니다.', 'Which videos the automatic scan looks for.')}</p>
      <TextInput
        label={tx('먼저 찾을 가수 (쉼표로 구분, 한글·영문 표기 모두)', 'Singers learned first (comma separated, Korean and Latin spelling)')}
        value={artistDraft}
        onChange={setArtistText}
        multiline
        rows={3}
        testId="learn-artists-input"
      />
      <TextInput
        label={tx('같은 이름의 다른 표기 (한 줄에 한 묶음, = 로 구분. 예: 빅뱅 = BIGBANG)', 'The same name in other spellings (one group a line, separated by =; e.g. 빅뱅 = BIGBANG)')}
        hint={tx('영문 제목의 안무 영상이 한글 노래방 곡을 찾게 합니다. 가수와 곡 모두 쓸 수 있어요.', 'Lets a dance video titled in Latin letters find a Hangul noraebang song. Singers and songs both work.')}
        value={aliasDraft}
        onChange={setAliasText}
        multiline
        rows={4}
        testId="learn-aliases-input"
      />
      <Switch
        checked={artists.meta?.value.searchSungSongs ?? false}
        disabled={!artists.meta || artists.saving}
        label={tx('1인 안무 영상 자동으로 찾기', 'Find one person dancing by itself')}
        description={tx(
          '켜면 자동 스캔이 링크와 채널로 모은 영상 다음에, 많이 부른 곡과 먼저 찾을 가수 곡의 1인 안무 영상을 검색해 스캔합니다 (곡마다 검색 1번, 100포인트). 꺼 두면 검색 한도를 쓰지 않습니다.',
          'When on, after the pasted videos and those of the registered channels, the automatic scan searches one person dancing the most sung songs and the priority singers\' songs (one search, 100 units, a song). Off: no search quota is used.',
        )}
        onChange={async (on) => {
          const value = artists.meta?.value;
          if (!value) return;
          const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value: { ...value, searchSungSongs: on } } }).then(
            () => true,
            () => false,
          );
          setFailed(!ok);
          await artists.reload();
        }}
        testId="learn-search-sung"
      />
      <Switch
        checked={artists.meta?.value.autoRepair ?? true}
        disabled={!artists.meta || artists.saving}
        label={tx('막힌 곡 스스로 고치기', 'Put stuck songs right by itself')}
        description={tx(
          '목록에 있는 곡만 고칩니다. 재생 안 되는 노래방 영상은 재생되는 영상으로 바꾸고, 안무 영상이 없으면 다시 찾습니다. 하루 검색 한도의 70%까지만 쓰고 나머지는 손님 검색에 남깁니다.',
          "Only songs on the list: a karaoke video that does not play is changed for one that does, and dance videos are looked for again. It uses at most 70% of the day's searches; the rest is for visitors.",
        )}
        onChange={async (on) => {
          const value = artists.meta?.value;
          if (!value) return;
          const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value: { ...value, autoRepair: on } } }).then(
            () => true,
            () => false,
          );
          setFailed(!ok);
          await artists.reload();
        }}
        testId="learn-auto-repair"
      />
      <Switch
        checked={artists.meta?.value.autoFinish ?? true}
        disabled={!artists.meta || artists.saving}
        label={tx('스캔한 곡 저절로 완료하기', 'Finish scanned songs by itself')}
        description={tx(
          `스캔이 ${PUBLISH_SCORE}점 이상이면 "완료하기"를 누르지 않아도 손님에게 보입니다. 시간 날 때 "완성된 댄스곡"의 "검수할 것"에서 보고, 이상하면 반려하세요.`,
          `A dance that scored ${PUBLISH_SCORE} or more is given to visitors without "Finish". Look at it under "To review" in "Finished dance songs" when you have time, and turn it down if it is not right.`,
        )}
        onChange={async (on) => {
          const value = artists.meta?.value;
          if (!value) return;
          const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value: { ...value, autoFinish: on } } }).then(
            () => true,
            () => false,
          );
          setFailed(!ok);
          await artists.reload();
        }}
        testId="learn-auto-finish"
      />
      {/* D-117: how many songs a day are looked for (the default daily budget is 10,000 units). */}
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span>{tx('하루에 찾을 곡 수', 'Songs looked for a day')}</span>
        <input
          type="number"
          min={1}
          max={200}
          className="gk-focusable min-h-11 w-24 rounded-skin-md border border-line bg-surface px-2 text-fg"
          value={songsText ?? String(artists.meta?.value.autoFindSongsPerDay ?? 50)}
          onChange={(event) => setSongsText(event.target.value)}
          onBlur={async () => {
            const value = artists.meta?.value;
            const songs = Number(songsText);
            if (!value || songsText === null) return;
            if (!Number.isInteger(songs) || songs < 1 || songs > 200) {
              setFailed(true);
              return;
            }
            const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value: { ...value, autoFindSongsPerDay: songs } } }).then(
              () => true,
              () => false,
            );
            setFailed(!ok);
            if (ok) {
              setSongsText(null);
              await artists.reload();
            }
          }}
          data-testid="learn-songs-per-day"
        />
        <span className="text-muted">
          {tx(
            `곡마다 100포인트 · ${Number(songsText ?? artists.meta?.value.autoFindSongsPerDay ?? 50) * 100}포인트/일 (기본 하루 한도 10,000, 노래 검색과 함께 씀)`,
            `100 units a song · ${Number(songsText ?? artists.meta?.value.autoFindSongsPerDay ?? 50) * 100} units a day (default daily budget 10,000, shared with song search)`,
          )}
        </span>
      </label>
      {failed ? (
        <Notice tone="danger" testId="learn-artists-error">
          {tx('설정을 저장하지 못했습니다. 이름은 2글자 이상, 하루 곡 수는 1~200이어야 합니다.', 'The settings could not be saved. Each name needs at least 2 letters, songs a day 1-200.')}
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={(artistText === null && aliasText === null) || artists.saving}
          onClick={async () => {
            const list = artistDraft
              .split(/[,\n]/)
              .map((name) => name.trim())
              .filter(Boolean);
            const aliases = aliasDraft
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean);
            if (!artists.meta) return;
            // Everything else of the setting stays as it is.
            const value = { ...artists.meta.value, priorityArtists: list, nameAliases: aliases };
            artists.setDraft(value);
            const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value } }).then(
              () => true,
              () => false,
            );
            setFailed(!ok);
            if (ok) {
              setArtistText(null);
              setAliasText(null);
              await artists.reload();
            }
          }}
          data-testid="learn-artists-save"
        >
          {tx('가수 목록 저장', 'Save the singers')}
        </Button>
      </div>
    </section>
  );
}
