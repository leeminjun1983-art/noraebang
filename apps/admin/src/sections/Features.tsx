'use client';

import { FEATURE_NAMES, type FeatureName } from '@gk/settings';
import { Switch } from '@gk/ui';
import { SectionHeader } from '@/components/Loadable';
import { SettingCard } from '@/components/SettingCard';
import { useAdminLang, useTx } from '@/lib/tx';

const LABELS: Record<FeatureName, { ko: [string, string]; en: [string, string] }> = {
  search: { ko: ['노래 검색', '끄면 링크로 추가하기만 남습니다.'], en: ['Song search', 'When off, only "add by link" remains.'] },
  addByLink: { ko: ['YouTube 링크로 추가', '검색 제공자 없이도 동작합니다.'], en: ['Add by YouTube link', 'Works without the search provider.'] },
  karaokeChart: { ko: ['노래방 인기차트 표시', '앱의 홈과 검색 첫 화면에 보입니다(지금은 한국, TJ 공개 순위). 꺼도 노래방영상검수는 차트 순서를 계속 따릅니다.'], en: ['Noraebang chart', 'Shown on the app\'s home and search start (Korea for now, TJ\'s published ranking). The review keeps following the chart when off.'] },
  rooms: { ko: ['TV 연결·QR 리모컨·다중 사용자 룸', ''], en: ['TV link, QR remote and rooms', ''] },
  lyrics: { ko: ['가사 패널', '끄더라도 재생과 예약은 그대로 동작합니다.'], en: ['Lyrics panel', 'Playback and reservations keep working when off.'] },
  pronunciation: { ko: ['국가별 발음 가사', ''], en: ['Pronunciation lyrics', ''] },
  pronunciationSuggestions: { ko: ['사용자 발음 수정 제안', ''], en: ['User pronunciation suggestions', ''] },
  danceCoach: { ko: ['댄스 코치', ''], en: ['Dance Coach', ''] },
  danceVideo: { ko: ['댄스 코치 안무 영상', '노래의 안무 영상을 두 번째 YouTube 플레이어로 보여 줍니다. 처음 찾는 노래는 검색 할당량을 씁니다(하루 20곡까지).'], en: ['Dance Coach choreography video', "Shows the song's dance practice video in a second YouTube player. A song looked up for the first time uses search quota (20 songs a day at most)."] },
  cameraAnalysis: { ko: ['카메라 동작 분석 (기기 내 처리)', '영상은 서버로 전송·저장되지 않습니다.'], en: ['Camera motion analysis (on-device)', 'Video is never sent to or stored on the server.'] },
  singingScore: { ko: ['노래 점수', '휴대폰이 노래를 듣고, 곡이 끝나면 화면에 점수를 보여 줍니다.'], en: ['Singing score', 'The phone listens to the singing and the screen shows points after the song.'] },
  microphone: { ko: ['휴대폰 무선 마이크 (실험 기능)', ''], en: ['Phone wireless microphone (experimental)', ''] },
  carMode: { ko: ['차량 모드', ''], en: ['Car mode', ''] },
  ads: { ko: ['광고 영역', '끄면 광고 영역이 전혀 표시되지 않습니다.'], en: ['Ad slots', 'When off, no ad area is shown at all.'] },
  favorites: { ko: ['즐겨찾기·최근 기록', ''], en: ['Favorites and recent history', ''] },
};

/** §17 기능 활성화·비활성화. */
export function FeaturesSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  return (
    <div>
      <SectionHeader
        title={tx('기능 켜기·끄기', 'Feature switches')}
        description={tx('기능을 끄면 해당 화면과 API만 비활성화되고 나머지 서비스는 그대로 동작합니다.', 'Turning a feature off disables only its screens and API; the rest of the service keeps working.')}
      />
      <SettingCard settingKey="features">
        {({ draft, patch }) => (
          <div className="grid gap-1 md:grid-cols-2">
            {FEATURE_NAMES.map((name) => {
              const [label, description] = LABELS[name][lang];
              return <Switch key={name} label={label} description={description || undefined} checked={draft[name]} onChange={(checked) => patch({ [name]: checked })} testId={`feature-${name}`} />;
            })}
          </div>
        )}
      </SettingCard>
    </div>
  );
}
