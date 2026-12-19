import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db';
import type { Env } from './env';
import type { AdminAuthService } from './services/admin-auth';
import type { ApiUsageService } from './services/api-usage';
import type { DanceService } from './services/dance';
import type { DanceVideoService } from './services/dance-video';
import type { ErrorLogService } from './services/error-log';
import type { LyricsService } from './services/lyrics';
import type { PlaybackService } from './services/playback';
import type { PronunciationService } from './services/pronunciation';
import type { QaReportService } from './services/qa-report';
import type { ReviewService } from './services/review';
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
  /** Singers' names in other scripts, read from video titles (D-087). */
  aliases: AliasService;
  /** Search suggestions while typing. */
  suggest: SuggestService;
  lyrics: LyricsService;
  pronunciation: PronunciationService;
  rooms: RoomService;
  dance: DanceService;
  /** Choreography videos found for a song (D-095). */
  danceVideo: DanceVideoService;
}
