import type { ComponentType } from 'react';
import type { IconName } from '@gk/ui';
import { AllSettingsSection } from './AllSettings';
import { AdsSection } from './Ads';
import { AuditSection } from './Audit';
import { DanceSection } from './Dance';
import { DanceMotionSection } from './DanceMotion';
import { DanceMatchSection } from './DanceMatch';
import { ErrorsSection } from './Errors';
import { FeaturesSection } from './Features';
import { LyricsSection } from './Lyrics';
import { OverviewSection } from './Overview';
import { PlayTestSection } from './PlayTest';
import { MicrophoneSection } from './Microphone';
import { PronunciationSection } from './Pronunciation';
import { QaSection } from './Qa';
import { ReviewSection } from './Review';
import { RoomsSection } from './Rooms';
import { SearchSection } from './Search';
import { SiteMapSection } from './SiteMap';
import { SkinsSection } from './Skins';
import { UsageSection } from './Usage';

export interface AdminSection {
  id: string;
  icon: IconName;
  /** [Korean, English] */
  title: [string, string];
  group: 'service' | 'content' | 'operations';
  /** Shown as a tab on this section's page instead of in the side menu. */
  parent?: string;
  /** Kept, but in no menu: opened by a link or its address only. */
  hidden?: boolean;
  /** [Korean, English] on that row of tabs, when it differs from the title. */
  tab?: [string, string];
  component: ComponentType<{ sectionId: string }>;
  /** Sections with the same value share one mounted screen: a running scan goes on when switching between them. */
  keep?: string;
}

/** Dashboard navigation. Each module adds its own section here (work order §17). */
export const SECTIONS: readonly AdminSection[] = [
  { id: 'overview', icon: 'home', title: ['서비스 상태', 'Service status'], group: 'service', component: OverviewSection },
  // D-148: always at the top of the side menu, as a small map of its own.
  { id: 'map', icon: 'queue', title: ['전체 맵', 'Site map'], group: 'service', component: SiteMapSection },
  { id: 'features', icon: 'bolt', title: ['기능 켜기·끄기', 'Feature switches'], group: 'service', component: FeaturesSection },
  { id: 'search', icon: 'search', title: ['노래 검색', 'Song search'], group: 'content', component: SearchSection },
  { id: 'review', icon: 'check', title: ['노래방영상검수', 'Karaoke video review'], tab: ['영상 검수', 'Videos'], group: 'content', component: ReviewSection },
  { id: 'playtest', icon: 'play', title: ['재생 테스트', 'Playback test'], group: 'content', parent: 'review', component: PlayTestSection },
  { id: 'lyrics', icon: 'lyrics', title: ['가사', 'Lyrics'], group: 'content', parent: 'review', component: LyricsSection },
  { id: 'pronunciation', icon: 'globe', title: ['발음 가사', 'Pronunciation lyrics'], group: 'content', parent: 'review', component: PronunciationSection },
  { id: 'dance-videos', icon: 'play', title: ['안무영상검수', 'Dance video review'], tab: ['노래와 짝짓기', 'Match to songs'], group: 'content', component: DanceMatchSection },
  { id: 'dance-inbox', icon: 'play', title: ['채널·링크로 모은 영상', 'From channels and links'], group: 'content', parent: 'dance-videos', hidden: true, component: DanceSection, keep: 'dance' },
  { id: 'dance', icon: 'dance', title: ['댄스모션검수', 'Dance motion review'], tab: ['동작 읽고 검사', 'Read and check'], group: 'content', component: DanceMotionSection },
  { id: 'dance-learn', icon: 'dance', title: ['예전 화면·설정', 'Earlier screen, settings'], group: 'content', parent: 'dance', component: DanceSection, keep: 'dance' },
  { id: 'rooms', icon: 'users', title: ['룸 (TV 연결·리모컨)', 'Rooms (TV link & remotes)'], group: 'content', component: RoomsSection },
  { id: 'microphone', icon: 'mic', title: ['휴대폰 마이크', 'Phone microphone'], group: 'content', component: MicrophoneSection },
  { id: 'skins', icon: 'palette', title: ['디자인 스킨', 'Design skins'], group: 'content', component: SkinsSection },
  { id: 'ads', icon: 'info', title: ['광고·홍보', 'Ads & promotions'], group: 'content', component: AdsSection },
  { id: 'qa', icon: 'check', title: ['검수 결과', 'QA results'], group: 'operations', component: QaSection },
  { id: 'errors', icon: 'alert', title: ['오류 기록', 'Error log'], group: 'operations', component: ErrorsSection },
  { id: 'usage', icon: 'info', title: ['API 사용량', 'API usage'], group: 'operations', component: UsageSection },
  { id: 'audit', icon: 'history', title: ['변경 이력', 'Change history'], group: 'operations', component: AuditSection },
  { id: 'settings', icon: 'settings', title: ['전체 설정 (고급)', 'All settings (advanced)'], group: 'operations', component: AllSettingsSection },
];

export const GROUP_TITLES: Record<AdminSection['group'], [string, string]> = {
  service: ['서비스', 'Service'],
  content: ['콘텐츠·기능 설정', 'Content & features'],
  operations: ['운영', 'Operations'],
};
