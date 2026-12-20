'use client';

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

  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="learn-artists" aria-labelledby="learn-artists-title">
      <h3 id="learn-artists-title" className="font-display text-lg font-bold">
        {tx('안무 익히기 설정', 'Learning settings')}
      </h3>
      <TextInput
        label={tx('먼저 익힐 가수 (쉼표로 구분, 한글·영문 표기 모두)', 'Singers learned first (comma separated, Korean and Latin spelling)')}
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
        label={tx('많이 부른 곡의 안무 영상도 검색하기', 'Also search dance videos of the most sung songs')}
        description={tx(
          '켜면 자동 익히기가 붙여 넣은 영상과 등록한 채널 영상 다음에, 많이 부른 곡의 안무 영상을 검색해 익힙니다 (하루 20곡, 검색 한도 사용). 꺼 두면 검색 한도를 쓰지 않습니다.',
          'When on, after the pasted videos and those of the registered channels, automatic learning searches dance videos of the most sung songs (20 songs a day, uses the search quota). Off: no search quota is used.',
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
      {failed ? (
        <Notice tone="danger" testId="learn-artists-error">
          {tx('가수 목록을 저장하지 못했습니다. 이름은 2글자 이상이어야 합니다.', 'The singers could not be saved. Each name needs at least 2 letters.')}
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
            const searchSungSongs = artists.meta?.value.searchSungSongs ?? false;
            artists.setDraft({ priorityArtists: list, nameAliases: aliases, searchSungSongs });
            const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value: { priorityArtists: list, nameAliases: aliases, searchSungSongs } } }).then(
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
