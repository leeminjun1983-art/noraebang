import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { YOUTUBE_REGION_CODES } from '@gk/i18n';
import type { LicensedLyricsProvider } from '@gk/lyrics';
import type { PronunciationResources } from '@gk/pronunciation/engine';
import { createNodeResources } from '@gk/pronunciation/server';
import { parseAliasLines, type RawVideo, type SearchProvider } from '@gk/search';
import { createFixtureProvider, createYouTubeProvider, fetchOEmbed, type ProviderUsageListener } from '@gk/search/server';
import { isAppError } from '@gk/shared-types';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { ServerContext } from './context';
import type { Db } from './db';
import type { Env } from './env';
import { attachRoomSocket, type RoomSocketOptions } from './http/room-socket';
import { buildCspDirectives, frameSameSite, isAdminPage, PERMISSIONS_POLICY } from './http/security';
import { registerStatic, resolveStaticDirs } from './http/static';
import { connectLyricsProvider } from './providers/lyrics-provider';
import { registerAdminRoutes } from './routes/admin';
import { registerDanceRoutes } from './routes/dance';
import { registerLyricsRoutes } from './routes/lyrics';
import { registerPublicRoutes } from './routes/public';
import { registerFactoryStatusRoute } from './routes/factory-status';
import { registerReportRoutes } from './routes/report';
import { registerRoomRoutes } from './routes/rooms';
import { registerSearchRoutes } from './routes/search';
import { AdminAuthService } from './services/admin-auth';
import { SongbookService } from './services/songbook';
import { AliasService } from './services/aliases';
import { ApiUsageService, asWork, workOfRequest } from './services/api-usage';
import { ErrorLogService } from './services/error-log';
import { DanceService } from './services/dance';
import { SongWorkService } from './services/song-work';
import { FactoryCheckService } from './services/factory-check';
import { DanceDutiesService } from './services/dance-duties';
import { DanceRepairService } from './services/dance-repair';
import { DanceFindsService, FIND_AUTO_SONGS_PER_DAY } from './services/dance-finds';
import { DanceProblemsService } from './services/dance-problems';
import { RunningWorkService } from './services/running-work';
import { ScanLogService } from './services/scan-log';
import { DanceSongsService } from './services/dance-songs';
import { DanceInboxService } from './services/dance-inbox';
import { LearnQueueService } from './services/dance-learn-queue';
import { LearnedLibrary } from './services/dance-learned';
import { DanceVideoService } from './services/dance-video';
import { KeepAwakeService } from './services/keep-awake';
import { LyricsService } from './services/lyrics';
import { KaraokeGateService } from './services/karaoke-gate';
import { PlaybackService } from './services/playback';
import { MAKER_CHANNELS, VideoListService } from './services/video-list';
import { KaraokeChartService, type ChartSource } from './services/karaoke-chart';
import { fetchTjChart } from './providers/tj-chart';
import { ReviewService } from './services/review';
import { SuggestService } from './services/suggest';
import { PronunciationService } from './services/pronunciation';
import { QaReportService } from './services/qa-report';
import { RoomService, type RoomServiceOptions } from './services/rooms';
import { SearchService } from './services/search';
import { SettingsService } from './services/settings';
import { getBuildInfo } from './version';

export type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';

export interface BuildAppOptions {
  env: Env;
  db: Db;
  now?: () => number;
  /** Fastify logger option; defaults to the env log level (silent in tests). */
  logger?: boolean;
  /** Directory of the running server file (used to locate the exported web/admin apps). */
  serverDir?: string;
  /** API requests per minute per client address (default 600). Pages and assets are not counted. */
  rateLimitMax?: number;
  /** Settings cache TTL override (tests use 0 to observe changes immediately). */
  settingsCacheTtlMs?: number;
  /** The search provider itself (tests inject a sample catalog they can change). */
  searchProvider?: SearchProvider;
  /** The countries' noraebang charts (tests inject their own; none is read in tests otherwise). */
  chartSources?: Readonly<Record<string, ChartSource>>;
  /** D-231: sample channels that count as karaoke makers. In tests every channel does, unless a test looks at the gate itself. */
  /** D-233: karaoke makers whose video names are read beside the registered channels' (tests: none). */
  makerChannels?: ReadonlyArray<{ channelId: string; title: string }>;
  sampleMaker?: (channelTitle: string) => boolean;
  /** Outbound HTTP used for external providers (tests inject a stand-in; nothing else uses it). */
  fetch?: typeof fetch;
  /** Pronunciation dictionaries (tests inject failing or counting stand-ins; the default loads the real ones on first use). */
  pronunciationResources?: PronunciationResources;
  /**
   * The licensed lyrics provider (M05). None ships with the app — see `src/providers/lyrics-provider.ts`;
   * tests inject a stand-in.
   */
  lyricsProvider?: LicensedLyricsProvider | null;
  /** How long the lyrics provider may take (tests shorten it). */
  lyricsProviderTimeoutMs?: number;
  /** Limits and timers of the rooms and of the room connection (tests shorten them). */
  rooms?: Omit<RoomServiceOptions, 'now' | 'onProblem'>;
  roomSocket?: RoomSocketOptions;
}

export interface BuiltApp {
  app: FastifyInstance;
  ctx: ServerContext;
}

export async function buildApp(options: BuildAppOptions): Promise<BuiltApp> {
  const { env, db } = options;
  const now = options.now ?? Date.now;
  const build = getBuildInfo(env);
  const production = env.NODE_ENV === 'production';
  const serverDir = options.serverDir ?? import.meta.dirname;

  const app = Fastify({
    logger:
      options.logger === false || env.NODE_ENV === 'test' || env.LOG_LEVEL === 'silent'
        ? false
        : { level: env.LOG_LEVEL, redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 64 * 1024,
  });

  const errorLog = new ErrorLogService(db, build.version, (error) => app.log.error({ err: error }, 'error log write failed'));
  const apiUsage = new ApiUsageService(db, now, (error) => app.log.error({ err: error }, 'api usage write failed'));
  const settings = new SettingsService(db, {
    now,
    cacheTtlMs: options.settingsCacheTtlMs,
    onProblem: (message, detail) => {
      app.log.warn({ detail }, message);
      void errorLog.record({ source: 'server', level: 'warn', module: 'M14', code: 'SETTINGS_FALLBACK', message, context: detail });
    },
  });

  // M02: the search provider. The sample catalog is for development and tests only (env.ts refuses it in production).
  const providerId = env.SEARCH_PROVIDER === 'fixture' ? 'fixture' : 'youtube';
  const onUsage: ProviderUsageListener = (endpoint, units, ok) => void apiUsage.record(providerId, endpoint, units, ok);
  const provider =
    options.searchProvider ??
    (providerId === 'fixture'
      ? createFixtureProvider({ onUsage })
      : createYouTubeProvider({ apiKey: env.YOUTUBE_API_KEY, regionCodes: YOUTUBE_REGION_CODES, onUsage, fetch: options.fetch }));
  const playback = new PlaybackService(db, now);
  // Ranking order of what is known: reports about the video itself, then the review of registered
  // channels (kept longer than reports), then the hint from other videos of the channel.
  let review: ReviewService | null = null;
  // Names of singers in other scripts ("크러쉬" / "Crush"), read from titles (D-087).
  const aliases = new AliasService({ db, now, reviewTitles: () => review?.titles() ?? [], onError: (error) => app.log.warn({ err: error }, 'artist alias write failed') });
  const gate = new KaraokeGateService(db, () => settings.get('search.rules'), options.sampleMaker ?? (() => env.NODE_ENV === 'test' || provider.id === 'fixture'));
  const search = new SearchService({
    db,
    gate,
    playback: (video, country) => playback.own(video.videoId, country) ?? review?.lookup(video.videoId, country) ?? playback.hint(video.channelId, country),
    // The reviewed channels' videos that match join every search (D-086), also under the singer's
    // name in another script (D-087); when the provider cannot answer, they answer alone.
    catalog: (query) => {
      if (!review) return [];
      const found = new Map<string, RawVideo>();
      for (const [index, text] of [query, ...aliases.variants(query)].entries()) {
        for (const video of review.catalog(text, 200, index > 0)) if (!found.has(video.videoId)) found.set(video.videoId, video);
      }
      return [...found.values()];
    },
    spellings: (name) => aliases.variants(name),
    onVideos: (videos) => {
      aliases.learn(videos);
      void review?.adopt(videos).catch(() => undefined);
    },
    isNotice: (video) => review?.isNotice(video) ?? false,
    settings,
    apiUsage,
    errorLog,
    provider,
    now,
    // Automated tests never reach out to external hosts unless they inject their own stand-in.
    describeByLink: options.fetch || env.NODE_ENV !== 'test' ? (videoId) => fetchOEmbed(videoId, { fetch: options.fetch }) : undefined,
  });

  let karaokeChart: KaraokeChartService | null = null;
  const spellings = (name: string) => aliases.variants(name);
  review = new ReviewService({ db, now, search, playback, config: () => settings.get('review.config'), chart: (country) => karaokeChart?.songs(country) ?? [], spellings });
  const outbound = options.fetch ?? fetch;
  const chartSources = options.chartSources ?? (env.NODE_ENV === 'test' ? {} : { KR: { id: 'TJ', fetch: (at: number) => fetchTjChart(at, outbound) } });
  const videoLists = new VideoListService({ db, now, search, review, errorLog, spellings, learn: (videos) => aliases.learn(videos), makers: options.makerChannels ?? (env.NODE_ENV === 'test' || provider.id === 'fixture' ? [] : MAKER_CHANNELS) });
  karaokeChart = new KaraokeChartService({ db, now, search, review, errorLog, gate, sources: chartSources, spellings, lists: videoLists });

  const learned = new LearnedLibrary(db, (video) => review?.isNotice(video) ?? false, gate);
  const danceVideo = new DanceVideoService(db, search);
  const danceInbox = new DanceInboxService(db, search, learned, async () => parseAliasLines((await settings.get('dance.learn')).nameAliases), now, () => ctx.danceRepair.pending(), (title) => videoLists.songsNamedBy(title));
  const danceFinds = new DanceFindsService(db, search, danceVideo, now, (title, channelTitle, search) => danceInbox.playableSong(title, channelTitle, search), (video) => review?.isNotice(video) ?? false, gate);
  const learnQueue = new LearnQueueService(db);
  const running = new RunningWorkService(now, build.fingerprint);
  const danceDuties = new DanceDutiesService({ db, finds: danceFinds, learned, learnQueue, errorLog, running: () => running.list(), finishing: async () => (await settings.get('dance.learn')).autoFinish, now });
  const ctx: ServerContext = {
    env,
    build,
    db,
    now,
    log: app.log,
    startedAt: now(),
    settings,
    adminAuth: new AdminAuthService(db, { password: env.ADMIN_PASSWORD, passwordHash: env.ADMIN_PASSWORD_HASH, now }),
    errorLog,
    apiUsage,
    qaReport: new QaReportService(env, build, serverDir),
    search,
    playback,
    review,
    karaokeChart,
    videoLists,
    songbook: new SongbookService({ db, now, lists: videoLists, search, spellings, chart: () => karaokeChart?.songs('KR') ?? [] }),
    aliases,
    suggest: new SuggestService({ db, now, startScreenTitles: (country) => search.startScreenTitles(country) }),
    lyrics: new LyricsService(db, settings, {
      provider: options.lyricsProvider === undefined ? connectLyricsProvider(env) : options.lyricsProvider,
      providerTimeoutMs: options.lyricsProviderTimeoutMs,
      now,
      onProviderProblem: (problem) => {
        app.log.warn(problem, 'lyrics provider problem');
        void errorLog.record({ source: 'server', level: 'warn', module: 'M05', code: problem.code, message: problem.message });
      },
    }),
    // M06: the dictionaries are large, so nothing is loaded until the first song needs one.
    pronunciation: new PronunciationService({ db, settings, errorLog, resources: options.pronunciationResources ?? createNodeResources() }),
    rooms: new RoomService(db, settings, {
      badAttemptLimit: env.ROOM_WRONG_CODE_LIMIT,
      ...options.rooms,
      now,
      onProblem: (problem) => {
        app.log.warn(problem, 'room problem');
        void errorLog.record({ source: 'server', level: 'warn', module: 'M08', code: problem.code, message: problem.message, context: problem.detail });
      },
    }),
    dance: new DanceService(db, settings, learned),
    learned,
    learnQueue,
    danceInbox,
    danceVideo,
    danceFinds,
    karaokeGate: gate,
    danceProblems: new DanceProblemsService(db),
    scanLog: new ScanLogService(db),
    danceDuties,
    factoryCheck: new FactoryCheckService({ db, finds: danceFinds, learned, learnQueue, duties: danceDuties, errorLog, running: () => running.list(), build: build.fingerprint, now }),
    danceRepair: new DanceRepairService({ db, search, gate, lists: videoLists, duties: danceDuties, finds: danceFinds, inbox: danceInbox, errorLog, enabled: async () => (await settings.get('dance.learn')).autoRepair, learned, finishing: async () => (await settings.get('dance.learn')).autoFinish, refused: (id) => playback.own(id, 'KR') === 'blocked', now, chartWaiting: () => karaokeChart?.waiting ?? false }),
    danceSongs: new DanceSongsService(db, danceFinds),
    running,
    songWork: new SongWorkService(db, search, danceInbox, danceFinds, danceVideo, FIND_AUTO_SONGS_PER_DAY, now),
  };
  await ctx.apiUsage.warmUp();
  // Calls counted just before a restart are written before the database is closed.
  app.addHook('onClose', async () => ctx.apiUsage.settled());
  // Expired search answers are removed at start and on a timer, not only while people search.
  const stopSearchMaintenance = search.startMaintenance({ onError: (error) => app.log.warn({ err: error }, 'search cache clean-up failed') });
  app.addHook('onClose', async () => stopSearchMaintenance());
  // Playback reports are read before the first request is answered: a search that arrived while
  // they were still being read listed refused videos as if nothing was known about them.
  await ctx.playback.load().catch((error: unknown) => app.log.warn({ err: error }, 'playback reports could not be read at start'));
  // Playback reports and stored searches are read at start and old ones removed on a timer.
  const stopPlaybackMaintenance = ctx.playback.startMaintenance((error) => app.log.warn({ err: error }, 'playback report clean-up failed'));
  const stopSuggestMaintenance = ctx.suggest.startMaintenance((error) => app.log.warn({ err: error }, 'search suggestion clean-up failed'));
  const stopDanceVideoMaintenance = asWork('dance_videos', () => ctx.danceVideo.startMaintenance((error) => app.log.warn({ err: error }, 'dance video clean-up failed')));
  const stopDanceFindsMaintenance = asWork('dance_videos', () => ctx.danceFinds.startMaintenance((error) => app.log.warn({ err: error }, 'dance finds clean-up failed')));
  // Tests take its steps themselves: on a timer it would add videos to the songs they are working with.
  const stopDanceRepair = env.NODE_ENV === 'test' ? () => undefined : ctx.danceRepair.startMaintenance((error) => app.log.warn({ err: error }, 'putting a stuck dance song right failed'));
  // D-203: once a day, and after each change of the program.
  const stopFactoryCheck = env.NODE_ENV === 'test' ? () => undefined : ctx.factoryCheck.startMaintenance((error) => app.log.warn({ err: error }, 'the daily check of the dance songs failed'));
  const keepAwake = new KeepAwakeService({ url: env.KEEP_AWAKE_URL, needed: () => ctx.danceRepair.pending(), apiUsage });
  const stopKeepAwake = env.NODE_ENV === 'test' ? () => undefined : keepAwake.startMaintenance((error) => app.log.warn({ err: error }, 'keeping the server awake failed'));
  const stopDanceInboxMaintenance = asWork('dance_channels', () => ctx.danceInbox.startMaintenance((error) => app.log.warn({ err: error }, 'dance channel reading failed')));
  // The review engine reads its channels at start (a sleeping server wakes up as a new process) and hourly.
  await ctx.review.load().catch((error: unknown) => app.log.warn({ err: error }, 'review data could not be read at start'));
  // D-185: only now is it known which channels number their songs.
  await ctx.danceFinds.dropNotices().catch((error: unknown) => app.log.warn({ err: error }, 'announcements could not be taken off the dance list'));
  await ctx.aliases.load().catch((error: unknown) => app.log.warn({ err: error }, 'artist aliases could not be read at start'));
  await ctx.karaokeChart.load().catch((error: unknown) => app.log.warn({ err: error }, 'the popularity charts could not be read at start'));
  // Tests read the chart themselves: on a timer it would spend search quota they are counting.
  const stopChart = env.NODE_ENV === 'test' ? () => undefined : asWork('chart', () => ctx.karaokeChart.startMaintenance((error) => app.log.warn({ err: error }, 'reading the popularity charts failed')));
  const stopPopular = env.NODE_ENV === 'test' ? () => undefined : asWork('popular', () => ctx.search.startPopularMaintenance((error) => app.log.warn({ err: error }, 'reading popular music ahead failed')));
  // Tests make the book themselves.
  // D-251: off. With the book in memory the live server (512 MB) ran out of it and restarted again and again; until it takes less, searches go to YouTube as before.
  const SONGBOOK_ON: boolean = false;
  const stopSongbook = env.NODE_ENV === 'test' || !SONGBOOK_ON ? () => undefined : asWork('songbook', () => ctx.songbook.startMaintenance((error) => app.log.warn({ err: error }, 'the songbook could not be made')));
  const stopReviewMaintenance = asWork('karaoke_review', () => ctx.review.startMaintenance((error) => app.log.warn({ err: error }, 'review run failed')));
  app.addHook('onClose', async () => {
    stopReviewMaintenance();
    stopSongbook();
    stopChart();
    stopPopular();
    stopPlaybackMaintenance();
    stopSuggestMaintenance();
    stopDanceVideoMaintenance();
    stopDanceFindsMaintenance();
    stopDanceInboxMaintenance();
    stopDanceRepair();
    stopFactoryCheck();
    stopKeepAwake();
  });

  // D-203: what a request spends is counted for who asked.
  app.addHook('onRequest', (req, _reply, done) => asWork(workOfRequest(req.url), done));

  // ---- Security middleware --------------------------------------------------------------
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: buildCspDirectives(env) },
    // The YouTube player is a cross-origin iframe; COEP would block it.
    crossOriginEmbedderPolicy: false,
    // YouTube's embedded player requires a Referer identifying the embedding site.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: production ? { maxAge: 15552000, includeSubDomains: false } : false,
    frameguard: { action: 'deny' },
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('Permissions-Policy', PERMISSIONS_POLICY);
    const csp = reply.getHeader('content-security-policy');
    if (isAdminPage(req.url) && typeof csp === 'string') reply.header('Content-Security-Policy', frameSameSite(csp)).header('X-Frame-Options', 'SAMEORIGIN');
  });

  await app.register(cookie);

  if (env.CORS_ORIGINS.length > 0) {
    await app.register(cors, {
      origin: env.CORS_ORIGINS,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['content-type', 'x-gk-csrf', 'x-gk-window'],
      maxAge: 600,
    });
  }

  // Only API calls are counted. Pages and their script / style files are cheap to serve, and a
  // whole party behind one Wi-Fi address opening the app at once must never be locked out.
  await app.register(rateLimit, {
    global: true,
    max: options.rateLimitMax ?? env.API_RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    allowList: (req) => !req.url.startsWith('/api/'),
  });

  // ---- Error handling --------------------------------------------------------------------
  app.setErrorHandler(async (error: FastifyError, req, reply) => {
    const routePath = req.routeOptions?.url ?? req.url.split('?')[0];
    if (isAppError(error)) {
      if (error.status >= 500) {
        req.log.error({ err: error }, error.message);
        void errorLog.record({
          source: 'server', level: 'error', module: error.module, code: error.code, message: error.message,
          context: { method: req.method, path: routePath },
        });
      }
      return reply.status(error.status).send({ error: error.toJSON() });
    }
    const status = typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 429) {
      return reply.status(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests', retryable: true, status: 429 } });
    }
    if (status >= 400 && status < 500) {
      const code = status === 404 ? 'NOT_FOUND' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_FAILED';
      return reply.status(status).send({ error: { code, message: error.message, status } });
    }
    req.log.error({ err: error }, 'unhandled error');
    void errorLog.record({
      source: 'server', level: 'error', code: 'INTERNAL_ERROR', message: error.message || 'unhandled error',
      context: { method: req.method, path: routePath, stack: error.stack },
    });
    // Never leak internals to clients.
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500 } });
  });

  // ---- Routes ------------------------------------------------------------------------------
  await registerPublicRoutes(app, ctx);
  await registerSearchRoutes(app, ctx);
  await registerLyricsRoutes(app, ctx);
  await registerDanceRoutes(app, ctx);
  await registerRoomRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);
  await registerReportRoutes(app, ctx);
  await registerFactoryStatusRoute(app, ctx);
  await registerStatic(app, resolveStaticDirs(env, serverDir));

  // ---- Room connection (WebSocket on the same server and port) ---------------------------------
  const roomSocket = attachRoomSocket(app, ctx, { maxConnectionsPerAddress: env.ROOM_CONNECTIONS_PER_ADDRESS, ...options.roomSocket });
  // Before the server stops listening: say goodbye to the connected browsers and write every room.
  app.addHook('preClose', async () => {
    await ctx.rooms.close();
    await roomSocket.close();
  });

  return { app, ctx };
}
