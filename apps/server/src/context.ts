import type { KaraokeGateService } from './services/karaoke-gate';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db';
import type { Env } from './env';
import type { AdminAuthService } from './services/admin-auth';
import type { ApiUsageService } from './services/api-usage';
import type { DanceService } from './services/dance';
import type { SongWorkService } from './services/song-work';
import type { DanceProblemsService } from './services/dance-problems';
import type { ScanLogService } from './services/scan-log';
import type { FactoryCheckService } from './services/factory-check';
import type { DanceDutiesService } from './services/dance-duties';
import type { DanceRepairService } from './services/dance-repair';
import type { DanceSongsService } from './services/dance-songs';
import type { DanceFindsService } from './services/dance-finds';
import type { DanceInboxService } from './services/dance-inbox';
import type { LearnQueueService } from './services/dance-learn-queue';
import type { LearnedLibrary } from './services/dance-learned';
import type { DanceVideoService } from './services/dance-video';
import type { ErrorLogService } from './services/error-log';
import type { LyricsService } from './services/lyrics';
import type { PlaybackService } from './services/playback';
import type { PronunciationService } from './services/pronunciation';
import type { QaReportService } from './services/qa-report';
import type { VideoListService } from './services/video-list';
import type { SongbookService } from './services/songbook';
import type { KaraokeChartService } from './services/karaoke-chart';
import type { ReviewService } from './services/review';
import type { RunningWorkService } from './services/running-work';
import type { RoomService } from './services/rooms';
import type { SearchService } from './services/search';
import type { AliasService } from './services/aliases';
import type { SettingsService } from './services/settings';
import type { SuggestService } from './services/suggest';
import type { BuildInfo } from './version';

/** Shared services handed to every route module. Later stages extend this interface. */
export interface ServerContext {
  env: Env;
  build: BuildInfo;
  db: Db;
  now: () => number;
  log: FastifyBaseLogger;
  startedAt: number;
  settings: SettingsService;
  adminAuth: AdminAuthService;
  errorLog: ErrorLogService;
  apiUsage: ApiUsageService;
  qaReport: QaReportService;
  search: SearchService;
  /** What real players reported per video (used by the search ranking). */
  playback: PlaybackService;
  /** Review engine: registered channels, their new uploads and what playback showed per country. */
  review: ReviewService;
  /** D-177: the popularity charts the review and the app follow. */
  karaokeChart: KaraokeChartService;
  videoLists: VideoListService;
  /** Singers and songs of the karaoke makers, looked up without a search (D-251). */
  songbook: SongbookService;
  /** Singers' names in other scripts, read from video titles (D-087). */
  aliases: AliasService;
  /** Search suggestions while typing. */
  suggest: SuggestService;
  lyrics: LyricsService;
  pronunciation: PronunciationService;
  rooms: RoomService;
  /** What the dance coach offers for a video; choreography the operator wrote (kept apart from the learned dances); videos switched off. */
  dance: DanceService;
  /** Choreography learned from dance videos and its links to noraebang videos (D-100 – D-111). */
  learned: LearnedLibrary;
  /** The automatic learning's to-do list and review box (D-102). */
  learnQueue: LearnQueueService;
  /** D-113: dance videos pasted or uploaded by registered dance channels, matched to their songs. */
  danceInbox: DanceInboxService;
  /** D-138: dance videos matched to karaoke songs, timed and decided on. */
  danceFinds: DanceFindsService;
  /** D-231: whether a video may be used as a karaoke video. */
  karaokeGate: KaraokeGateService;
  songWork: SongWorkService;
  /** D-157: what was wrong with a dance, and what became of it. */
  danceProblems: DanceProblemsService;
  scanLog: ScanLogService;
  /** D-168: puts stuck songs of the list right by itself. */
  /** D-200: what is next for each dance song, and who does it. */
  danceDuties: DanceDutiesService;
  factoryCheck: FactoryCheckService;
  danceRepair: DanceRepairService;
  danceSongs: DanceSongsService;
  /** D-166: what the operator's windows work at right now. */
  running: RunningWorkService;
  /** Choreography videos found for a song (D-095). */
  danceVideo: DanceVideoService;
}
