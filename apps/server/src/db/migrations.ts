import type { Db } from './types';

export interface Migration {
  id: string;
  sql: string;
}

/**
 * Schema migrations, applied in order and recorded in `schema_migrations`.
 * Never edit a migration that has been deployed — append a new one.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: '001_foundation',
    sql: `
      CREATE TABLE settings (
        key text PRIMARY KEY,
        value jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        updated_by text NOT NULL DEFAULT 'system'
      );

      CREATE TABLE audit_log (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        actor text NOT NULL,
        action text NOT NULL,
        target text NOT NULL DEFAULT '',
        before_value jsonb,
        after_value jsonb,
        note text NOT NULL DEFAULT ''
      );
      CREATE INDEX audit_log_at_idx ON audit_log (at DESC);

      CREATE TABLE admin_sessions (
        token_hash text PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        ip text NOT NULL DEFAULT '',
        user_agent text NOT NULL DEFAULT ''
      );

      CREATE TABLE error_log (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        source text NOT NULL,
        level text NOT NULL,
        module text NOT NULL DEFAULT '',
        code text NOT NULL DEFAULT '',
        message text NOT NULL,
        context jsonb,
        version text NOT NULL DEFAULT ''
      );
      CREATE INDEX error_log_at_idx ON error_log (at DESC);

      CREATE TABLE api_usage (
        day text NOT NULL,
        provider text NOT NULL,
        endpoint text NOT NULL,
        calls integer NOT NULL DEFAULT 0,
        units integer NOT NULL DEFAULT 0,
        errors integer NOT NULL DEFAULT 0,
        PRIMARY KEY (day, provider, endpoint)
      );
    `,
  },
  {
    id: '002_search',
    sql: `
      -- M02: answers of the search provider, kept for a limited time (never longer than 30 days).
      CREATE TABLE search_cache (
        key text PRIMARY KEY,
        provider text NOT NULL,
        endpoint text NOT NULL,
        payload jsonb NOT NULL,
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL
      );
      CREATE INDEX search_cache_expires_idx ON search_cache (expires_at);
    `,
  },
  {
    id: '003_lyrics_pronunciation',
    sql: `
      -- M05: lyrics registered by the operator. A row exists only with a confirmed right to show the words.
      CREATE TABLE lyrics (
        id text PRIMARY KEY,
        title text NOT NULL,
        artist text NOT NULL DEFAULT '',
        language text NOT NULL,
        synced boolean NOT NULL,
        lines jsonb NOT NULL,
        rights text NOT NULL,
        attribution text NOT NULL,
        rights_confirmed_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      -- Which lyrics belong to which video (operator lyrics or a built-in song, "builtin:...").
      CREATE TABLE lyrics_videos (
        video_id text PRIMARY KEY,
        lyrics_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX lyrics_videos_lyrics_idx ON lyrics_videos (lyrics_id);

      -- M06: converted lyrics, so that a song is converted once and not on every request.
      CREATE TABLE pronunciation_cache (
        key text PRIMARY KEY,
        lyrics_id text NOT NULL,
        target text NOT NULL,
        payload jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX pronunciation_cache_lyrics_idx ON pronunciation_cache (lyrics_id);

      -- Operator corrections. scope 'word': one word of a language, everywhere.
      -- scope 'line': one line of one lyrics document (every line with the same words).
      CREATE TABLE pronunciation_overrides (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        scope text NOT NULL,
        language text NOT NULL DEFAULT '',
        target text NOT NULL,
        lyrics_id text NOT NULL DEFAULT '',
        source_text text NOT NULL,
        replacement text NOT NULL,
        note text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX pronunciation_overrides_key_idx ON pronunciation_overrides (scope, language, target, lyrics_id, source_text);

      -- Corrections suggested by singers, waiting for the operator.
      CREATE TABLE pronunciation_suggestions (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        lyrics_id text NOT NULL,
        line_index integer NOT NULL,
        target text NOT NULL,
        original text NOT NULL,
        shown text NOT NULL,
        suggestion text NOT NULL,
        status text NOT NULL DEFAULT 'pending',
        created_at timestamptz NOT NULL DEFAULT now(),
        reviewed_at timestamptz
      );
      CREATE INDEX pronunciation_suggestions_status_idx ON pronunciation_suggestions (status, created_at DESC);
    `,
  },
  {
    id: '004_rooms',
    sql: `
      -- M07 / M08: rooms. The row is the copy that survives a restart; the running server keeps
      -- the rooms people are connected to in memory and writes every change back here.
      -- code and join_token let guests in (shown on the TV); the host token and the members'
      -- keys are stored as hashes only. A room that ends is deleted, which invalidates all of them.
      CREATE TABLE rooms (
        id text PRIMARY KEY,
        code text NOT NULL,
        join_token text NOT NULL,
        host_token_hash text NOT NULL,
        state jsonb NOT NULL,
        rev integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL
      );
      CREATE UNIQUE INDEX rooms_code_idx ON rooms (code);
      CREATE UNIQUE INDEX rooms_join_token_idx ON rooms (join_token);
      CREATE UNIQUE INDEX rooms_host_token_idx ON rooms (host_token_hash);
      CREATE INDEX rooms_expires_idx ON rooms (expires_at);
    `,
  },
  {
    id: '005_dance',
    sql: `
      -- M12: choreography registered by the operator. A row exists only with a confirmed right to use it.
      CREATE TABLE choreographies (
        id text PRIMARY KEY,
        title text NOT NULL,
        artist text NOT NULL DEFAULT '',
        document jsonb NOT NULL,
        rights_note text NOT NULL,
        rights_confirmed_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      -- Which choreography belongs to which video (a video has at most one).
      CREATE TABLE choreography_videos (
        video_id text PRIMARY KEY,
        choreography_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX choreography_videos_choreography_idx ON choreography_videos (choreography_id);

      -- Videos for which the operator switched the dance coach off.
      CREATE TABLE dance_blocked_videos (
        video_id text PRIMARY KEY,
        note text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: '006_playback_and_suggestions',
    sql: `
      -- M03 → M02: how playing a video inside this site went, reported by the visitors' players.
      -- Ids and counters only (no titles, nothing about the visitor); rows expire after 30 days.
      CREATE TABLE playback_reports (
        video_id text NOT NULL,
        country text NOT NULL DEFAULT '',
        channel_id text NOT NULL DEFAULT '',
        ok_count integer NOT NULL DEFAULT 0,
        blocked_count integer NOT NULL DEFAULT 0,
        last_ok_at timestamptz,
        last_blocked_at timestamptz,
        last_code text NOT NULL DEFAULT '',
        updated_at timestamptz NOT NULL,
        PRIMARY KEY (video_id, country)
      );
      CREATE INDEX playback_reports_updated_idx ON playback_reports (updated_at);

      -- M02: searches that found something, for suggestions while typing (text and counter only).
      CREATE TABLE search_terms (
        key text PRIMARY KEY,
        display text NOT NULL,
        count integer NOT NULL DEFAULT 0,
        last_at timestamptz NOT NULL
      );
      CREATE INDEX search_terms_last_idx ON search_terms (last_at);
    `,
  },
  {
    id: '007_playback_reporters',
    sql: `
      -- A refusal counts as a fact once two different visitors reported it (a number, not who they were).
      -- Reports stored before this are taken as one visitor's word.
      ALTER TABLE playback_reports ADD COLUMN blocked_reporters integer NOT NULL DEFAULT 0;
      UPDATE playback_reports SET blocked_reporters = 1 WHERE blocked_count > 0;
    `,
  },
  {
    id: '008_review',
    sql: `
      -- Review engine: registered channels, their videos (metadata only) and what playback showed
      -- per country. Nothing about visitors is stored.
      CREATE TABLE review_channels (
        channel_id text PRIMARY KEY,
        title text NOT NULL DEFAULT '',
        country text NOT NULL,
        added_at timestamptz NOT NULL,
        last_synced_at timestamptz,
        last_error text NOT NULL DEFAULT ''
      );
      CREATE TABLE review_videos (
        video_id text PRIMARY KEY,
        channel_id text NOT NULL,
        title text NOT NULL DEFAULT '',
        duration_sec integer,
        embeddable boolean,
        blocked_in text NOT NULL DEFAULT '',
        allowed_in text,
        live boolean NOT NULL DEFAULT false,
        added_at timestamptz NOT NULL,
        initial boolean NOT NULL DEFAULT false,
        rank integer NOT NULL DEFAULT 0,
        checked_at timestamptz NOT NULL,
        gone_at timestamptz
      );
      CREATE INDEX review_videos_channel_idx ON review_videos (channel_id);
      CREATE INDEX review_videos_checked_idx ON review_videos (checked_at);
      CREATE TABLE review_results (
        video_id text NOT NULL,
        country text NOT NULL,
        verdict text NOT NULL,
        source text NOT NULL,
        code text NOT NULL DEFAULT '',
        at timestamptz NOT NULL,
        PRIMARY KEY (video_id, country)
      );
    `,
  },
  {
    id: '009_review_depth',
    sql: `
      -- How many of a channel's newest videos were read when its back catalog was listed.
      ALTER TABLE review_channels ADD COLUMN depth integer NOT NULL DEFAULT 0;
    `,
  },
  {
    id: '010_review_versions',
    sql: `
      -- Which version of a song a video is ("[멜로디제거]" …), the song it belongs to and its
      -- catalogue number ("KY.49492"). Kept so that they survive when an unrefreshed title is deleted.
      ALTER TABLE review_videos ADD COLUMN version text NOT NULL DEFAULT 'standard';
      ALTER TABLE review_videos ADD COLUMN song_key text NOT NULL DEFAULT '';
      ALTER TABLE review_videos ADD COLUMN catalog text NOT NULL DEFAULT '';
    `,
  },
  {
    id: '011_review_catalog_end',
    sql: `
      -- The whole channel is listed (its older videos are read 5,000 at a time until the end).
      ALTER TABLE review_channels ADD COLUMN catalog_end boolean NOT NULL DEFAULT false;
    `,
  },
  {
    id: '012_artist_aliases',
    sql: `
      -- Names of one singer in two scripts ("크러쉬" / "Crush"), confirmed by two video titles (D-087).
      CREATE TABLE artist_aliases (
        name_a text NOT NULL,
        name_b text NOT NULL,
        learned_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (name_a, name_b)
      );
    `,
  },
  {
    id: '013_dance_videos',
    sql: `
      -- Choreography videos found for a karaoke video (M12, D-095): YouTube API data, kept 30 days at most.
      CREATE TABLE dance_video_links (
        video_id text PRIMARY KEY,
        candidates jsonb NOT NULL DEFAULT '[]'::jsonb,
        found boolean NOT NULL,
        looked_up_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX dance_video_links_looked_up_at ON dance_video_links (looked_up_at);
    `,
  },
  {
    id: '014_learned_dances',
    sql: `
      -- Choreography learned from a dance video on the operator's screen (M12, D-100): the rig poses
      -- of the centre dancer, keyed by the karaoke video the coach dances to. No picture, no sound.
      CREATE TABLE learned_dances (
        video_id text PRIMARY KEY,
        source_video_id text NOT NULL,
        data jsonb NOT NULL,
        frames integer NOT NULL,
        coverage real NOT NULL,
        learned_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: '015_learned_by_dance_video',
    sql: `
      -- D-101: what was learned belongs to the dance video, so every noraebang video that finds that
      -- dance video (other channels, other versions of the song) uses it. What was stored per
      -- noraebang video moves over (the latest for each dance video).
      CREATE TABLE learned_choreography (
        dance_video_id text PRIMARY KEY,
        title text NOT NULL DEFAULT '',
        data jsonb NOT NULL,
        frames integer NOT NULL,
        coverage real NOT NULL,
        learned_at timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO learned_choreography (dance_video_id, data, frames, coverage, learned_at)
        SELECT DISTINCT ON (source_video_id) source_video_id, data, frames, coverage, learned_at
        FROM learned_dances ORDER BY source_video_id, learned_at DESC;
      DROP TABLE learned_dances;
    `,
  },
  {
    id: '016_learn_attempts',
    sql: `
      -- D-102: dance videos the automatic learning tried and did not keep (for the operator to look
      -- at, or skipped for good), so the recommended list moves on. Learned ones are in
      -- learned_choreography.
      CREATE TABLE learn_attempts (
        dance_video_id text PRIMARY KEY,
        song_video_id text NOT NULL DEFAULT '',
        title text NOT NULL DEFAULT '',
        status text NOT NULL,
        reason text NOT NULL DEFAULT '',
        coverage real NOT NULL DEFAULT 0,
        tried_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: '017_song_versions',
    sql: `
      -- D-105: the versions of a song in a channel are looked up together (learned choreography
      -- found for one version is used by the others).
      CREATE INDEX IF NOT EXISTS review_videos_song_key_idx ON review_videos (song_key);
    `,
  },
  {
    id: '018_dance_solo_search',
    sql: `
      -- D-107: whether the videos of one person dancing the song were also looked for.
      ALTER TABLE dance_video_links ADD COLUMN IF NOT EXISTS solo_searched boolean NOT NULL DEFAULT false;
    `,
  },
  {
    id: '019_learned_song_links',
    sql: `
      -- D-110: the noraebang songs the operator confirmed for a learned dance video. Video ids
      -- only (nothing else from YouTube), so they are kept as long as what was learned.
      CREATE TABLE IF NOT EXISTS learned_song_links (
        dance_video_id text NOT NULL REFERENCES learned_choreography (dance_video_id) ON DELETE CASCADE,
        song_video_id text NOT NULL,
        linked_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (dance_video_id, song_video_id)
      );
      CREATE INDEX IF NOT EXISTS learned_song_links_song_idx ON learned_song_links (song_video_id);
      -- Every noraebang video → dance video link: those the dance video search found (D-095) and
      -- those the operator confirmed.
      CREATE OR REPLACE VIEW dance_links AS
        SELECT k.video_id, c.item->>'videoId' AS dance_video_id, false AS confirmed, c.n
          FROM dance_video_links k
          CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(k.candidates) = 'array' THEN k.candidates ELSE '[]'::jsonb END) WITH ORDINALITY AS c(item, n)
        UNION ALL
        SELECT s.song_video_id, s.dance_video_id, true, 0 FROM learned_song_links s;
    `,
  },
  {
    id: '020_learned_links_permanent',
    sql: `
      -- Review fix: what the dance video search found is deleted after 29 days (YouTube policy), and
      -- with it the only link of a song learned automatically. Links keep video ids only, so those
      -- of automatic learning are kept as long as what was learned; 'auto' tells them from those
      -- the operator confirmed (they rank like search results, not above them).
      ALTER TABLE learned_song_links ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false;
      -- Where the learned moves start against this noraebang video, in seconds (the operator sets it
      -- once per song; a visitor's own shift is added to it).
      ALTER TABLE learned_song_links ADD COLUMN IF NOT EXISTS offset_sec real NOT NULL DEFAULT 0;
      INSERT INTO learned_song_links (dance_video_id, song_video_id, auto)
        SELECT DISTINCT c.item->>'videoId', k.video_id, true
          FROM dance_video_links k
          CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(k.candidates) = 'array' THEN k.candidates ELSE '[]'::jsonb END) AS c(item)
          JOIN learned_choreography l ON l.dance_video_id = c.item->>'videoId'
        ON CONFLICT DO NOTHING;
      CREATE OR REPLACE VIEW dance_links AS
        SELECT k.video_id, c.item->>'videoId' AS dance_video_id, false AS confirmed, c.n
          FROM dance_video_links k
          CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(k.candidates) = 'array' THEN k.candidates ELSE '[]'::jsonb END) WITH ORDINALITY AS c(item, n)
        UNION ALL
        SELECT s.song_video_id, s.dance_video_id, NOT s.auto, 0 FROM learned_song_links s;
    `,
  },
  {
    id: '021_dance_inbox',
    sql: `
      -- D-113: the operator checked where the learned moves start against this noraebang video
      -- (0 s can be right, so the number alone does not tell). Only checked links are shown to visitors.
      ALTER TABLE learned_song_links ADD COLUMN IF NOT EXISTS timing_confirmed boolean NOT NULL DEFAULT false;
      -- D-113: dance videos the operator pasted or that a registered dance channel uploaded, matched
      -- to a noraebang song before they are learned. The title (YouTube data) is cleared after 29 days.
      CREATE TABLE IF NOT EXISTS dance_inbox (
        dance_video_id text PRIMARY KEY,
        source text NOT NULL,
        channel_id text NOT NULL DEFAULT '',
        title text NOT NULL DEFAULT '',
        song_video_id text NOT NULL DEFAULT '',
        status text NOT NULL,
        reason text NOT NULL DEFAULT '',
        added_at timestamptz NOT NULL DEFAULT now(),
        read_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS dance_inbox_status_idx ON dance_inbox (status, added_at);
      -- D-113: channels of one person dancing songs; their new uploads are read once a day.
      CREATE TABLE IF NOT EXISTS dance_channels (
        channel_id text PRIMARY KEY,
        title text NOT NULL DEFAULT '',
        added_at timestamptz NOT NULL DEFAULT now(),
        checked_at timestamptz,
        last_error text NOT NULL DEFAULT ''
      );
    `,
  },
  {
    // D-116: the same song learned from another dance video is compared with what is kept; when the
    // two agree they are merged into one ("검증됨") and the other is kept only as a source.
    id: '022_learned_verified',
    sql: `
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS verified_with text[] NOT NULL DEFAULT '{}';
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS merged_into text NOT NULL DEFAULT '';
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS compare jsonb;
      -- The channel the dance video is from: one person's videos are counted apart from other people's.
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS channel_id text NOT NULL DEFAULT '';
    `,
  },
  {
    // D-117: the automatic learning looks only for one person dancing a song (one search); the
    // practice video that visitors see beside the song is then still to be looked for.
    id: '023_dance_solo_first',
    sql: `
      ALTER TABLE dance_video_links ADD COLUMN IF NOT EXISTS practice_searched boolean NOT NULL DEFAULT true;
      -- Songs the automatic learning looked for, per quota day (kept across restarts: the server sleeps).
      CREATE TABLE IF NOT EXISTS dance_auto_usage (
        day text PRIMARY KEY,
        songs integer NOT NULL DEFAULT 0
      );
      -- D-117: finding one person dancing the sung songs is on by default now (the operator asked
      -- for it); a value saved while it was off by default is switched on once.
      UPDATE settings SET value = jsonb_set(value, '{searchSungSongs}', 'true'::jsonb), updated_at = now(), updated_by = 'migration'
       WHERE key = 'dance.learn' AND jsonb_typeof(value) = 'object';
    `,
  },
  {
    // D-121: the operator chose (2026-12-21) to start the learning over with the new scan (feet
    // read heel to toe, D-119; timing from the sound, D-120): what was learned and everything
    // waiting is cleared, and the learning settings go back to their defaults. What was learned is
    // copied first (our own data, without the YouTube titles), so it can be looked at again.
    // The hand-made choreographies (easy/medium/hard, kept for later) and the visitors' dance
    // settings are not touched; the search results for dance videos expire on their own (29 days).
    id: '024_dance_learn_reset',
    sql: `
      CREATE TABLE learned_choreography_backup_024 AS SELECT * FROM learned_choreography;
      UPDATE learned_choreography_backup_024 SET title = '';
      CREATE TABLE learned_song_links_backup_024 AS SELECT * FROM learned_song_links;
      DELETE FROM learned_song_links;
      DELETE FROM learned_choreography;
      DELETE FROM learn_attempts;
      DELETE FROM dance_inbox;
      DELETE FROM dance_channels;
      DELETE FROM dance_auto_usage;
      DELETE FROM settings WHERE key = 'dance.learn';
    `,
  },
  {
    // D-127: the operator had the group, stage and length rules taken away. What they left out is
    // forgotten, so that reading its channel again (or pasting it again) reads it as new.
    id: '025_dance_title_rules_removed',
    sql: `
      DELETE FROM dance_inbox WHERE status = 'skipped' AND reason IN ('group', 'moving_camera', 'too_long', 'not_dance');
    `,
  },
  {
    // D-128: the operator wants only the pasted videos and the registered channels learned: the
    // search for the sung and priority singers' songs is switched off once (it stays a setting).
    id: '026_dance_song_search_off',
    sql: `
      UPDATE settings SET value = jsonb_set(value, '{searchSungSongs}', 'false'::jsonb), updated_at = now(), updated_by = 'migration'
       WHERE key = 'dance.learn' AND jsonb_typeof(value) = 'object';
    `,
  },
  {
    // D-129: mirrored dance videos are learned and turned back. Which videos are mirrored is kept;
    // those left out before for being mirrored are forgotten, so their channel reads them as new.
    id: '027_dance_mirrored_learned',
    sql: `
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS mirrored boolean NOT NULL DEFAULT false;
      DELETE FROM dance_inbox WHERE status = 'skipped' AND reason = 'mirrored';
    `,
  },
  {
    // D-130: when the song search was last asked for a video whose song was not found, so each is
    // searched again at most every 20 hours.
    id: '028_dance_song_searched',
    sql: `ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS song_searched_at timestamptz;`,
  },
  {
    // D-131: why the song search did not settle a video's song (counted on the public status). The
    // videos searched before this was kept are searched again (answered from the search cache).
    id: '029_dance_song_miss',
    sql: `
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS song_miss text NOT NULL DEFAULT '';
      UPDATE dance_inbox SET song_searched_at = NULL WHERE status = 'no_song';
    `,
  },
  {
    // D-132: one song written many ways is one song now: the waiting videos are searched again
    // (answered from the search cache).
    id: '030_dance_song_search_again',
    sql: `UPDATE dance_inbox SET song_searched_at = NULL, song_miss = '' WHERE status = 'no_song';`,
  },
  {
    // D-133: the two songs a match could not tell apart, and for a match the noraebang video's
    // title and a second look at it. The videos matched by the song search and not learned yet are
    // matched again (the lists and the search answers weighed together; answered from the cache),
    // so each gets its title and its second look.
    id: '031_dance_song_check',
    sql: `
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS song_searches integer NOT NULL DEFAULT 1;
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS song_miss_detail text NOT NULL DEFAULT '';
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS song_label text NOT NULL DEFAULT '';
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS song_check text NOT NULL DEFAULT '';
      UPDATE dance_inbox i SET status = 'no_song', song_video_id = ''
       WHERE i.status = 'ready' AND i.song_searched_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = i.dance_video_id)
         AND NOT EXISTS (SELECT 1 FROM learn_attempts a WHERE a.dance_video_id = i.dance_video_id);
      UPDATE dance_inbox SET song_searched_at = NULL, song_miss = '' WHERE status = 'no_song';
    `,
  },
  {
    // D-134: pasted and channel videos are no longer left out, neither by the short look before
    // learning nor by their title or length: those left out are offered again (their song is
    // matched again where it was not looked for).
    id: '032_dance_inbox_nothing_left_out',
    sql: `
      UPDATE dance_inbox SET status = CASE WHEN song_video_id <> '' THEN 'ready' ELSE 'no_song' END, reason = '', song_searched_at = NULL
       WHERE status = 'skipped' AND reason IN ('unsuited', 'too_short', 'mirrored', 'group', 'moving_camera', 'too_long', 'not_dance');
      DELETE FROM learn_attempts a
       WHERE a.status = 'skipped' AND a.reason IN ('no_dancer', 'not_solo', 'body_hidden', 'dancer_size', 'camera_cuts', 'unplayable')
         AND EXISTS (SELECT 1 FROM dance_inbox i WHERE i.dance_video_id = a.dance_video_id);
    `,
  },
  {
    // D-135: the check sheet of a video looked at or scanned (people, body, size, light, angle,
    // clothes, picture, cuts), shown to the operator with the videos that wait for them.
    id: '033_learn_attempt_checks',
    sql: `ALTER TABLE learn_attempts ADD COLUMN IF NOT EXISTS checks JSONB;`,
  },
  {
    // D-138: the dance videos of each karaoke song: their length against the karaoke video, where
    // they start against it (dance time = karaoke time + offset_sec), what the operator decided
    // ('use': shown to visitors) and whether one person dances (scanned for the score later).
    // What YouTube told (titles, channels, lengths, regions) is read again or cleared before 30
    // days; the rest is ours and stays.
    id: '034_dance_finds',
    sql: `
      CREATE TABLE IF NOT EXISTS dance_find_songs (
        song_video_id text PRIMARY KEY,
        title text NOT NULL DEFAULT '',
        duration_sec real,
        hidden boolean NOT NULL DEFAULT false,
        added_at timestamptz NOT NULL DEFAULT now(),
        read_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS dance_finds (
        song_video_id text NOT NULL,
        dance_video_id text NOT NULL,
        position bigserial,
        source text NOT NULL,
        title text NOT NULL DEFAULT '',
        channel_title text NOT NULL DEFAULT '',
        duration_sec real,
        region jsonb,
        fit text NOT NULL DEFAULT 'unknown',
        mirrored boolean NOT NULL DEFAULT false,
        is_group boolean NOT NULL DEFAULT false,
        offset_sec real NOT NULL DEFAULT 0,
        sound text NOT NULL DEFAULT '',
        verdict text NOT NULL DEFAULT '',
        reasons text[] NOT NULL DEFAULT '{}',
        decided_at timestamptz,
        solo boolean,
        look text,
        checks jsonb,
        looked_at timestamptz,
        read_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (song_video_id, dance_video_id)
      );
      CREATE INDEX IF NOT EXISTS dance_finds_video_idx ON dance_finds (dance_video_id);
      -- Dance videos paired with a song before this list existed are taken in once.
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS taken_at timestamptz;
    `,
  },
  {
    // D-139: music videos beside the dance videos, and what the program confirmed by itself.
    id: '035_dance_find_kinds',
    sql: `
      ALTER TABLE dance_finds ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'dance';
      ALTER TABLE dance_finds ADD COLUMN IF NOT EXISTS by_program boolean NOT NULL DEFAULT false;
      ALTER TABLE dance_find_songs ADD COLUMN IF NOT EXISTS mv_looked_at timestamptz;
    `,
  },
  {
    // D-142: a reason in the operator's own words, the second search for one dancer, and the
    // shorts a channel brought without a song (nothing is deleted: they are marked as left out).
    id: '036_dance_find_notes',
    sql: `
      ALTER TABLE dance_finds ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
      ALTER TABLE dance_find_songs ADD COLUMN IF NOT EXISTS solo_looked_at timestamptz;
      UPDATE dance_inbox SET status = 'skipped', reason = 'partial'
       WHERE status = 'no_song' AND source = 'channel' AND title ~* '#shorts|쇼츠|챌린지|challenge|틱톡|릴스|앵글';
    `,
  },
  {
    // D-143: whose karaoke video a song on the dance list is (some channels refuse to play here),
    // and when another video of the song was looked for.
    id: '037_dance_find_song_channel',
    sql: `
      ALTER TABLE dance_find_songs ADD COLUMN IF NOT EXISTS channel_id text NOT NULL DEFAULT '';
      ALTER TABLE dance_find_songs ADD COLUMN IF NOT EXISTS channel_title text NOT NULL DEFAULT '';
      ALTER TABLE dance_find_songs ADD COLUMN IF NOT EXISTS swap_looked_at timestamptz;
      UPDATE dance_find_songs SET channel_title = 'TJ노래방' WHERE title ILIKE '%TJ노래방%';
    `,
  },
  {
    // D-144: the songs to work on, one after another. "name" is what the operator typed, never a YouTube title.
    id: '038_song_work',
    sql: `
      CREATE TABLE IF NOT EXISTS song_work (
        id bigserial PRIMARY KEY,
        song_video_id text NOT NULL DEFAULT '',
        name text NOT NULL DEFAULT '',
        source_video_id text NOT NULL DEFAULT '',
        priority smallint NOT NULL DEFAULT 2,
        status text NOT NULL DEFAULT 'waiting',
        reason text NOT NULL DEFAULT '',
        searched_at timestamptz,
        added_at timestamptz NOT NULL,
        updated_at timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS song_work_song_idx ON song_work (song_video_id);
    `,
  },
  {
    // D-147: a music video that runs beside the karaoke video in sections, each with its own shift on top of offset_sec.
    id: '039_dance_find_sections',
    sql: `ALTER TABLE dance_finds ADD COLUMN IF NOT EXISTS sections jsonb NOT NULL DEFAULT '[]';`,
  },
  {
    // D-157: what was wrong with a dance and what became of it; which videos a person said are
    // mirrored; how often and since when a video was scanned, and what the song's videos agree on.
    id: '040_dance_problems',
    sql: `
      CREATE TABLE IF NOT EXISTS dance_problems (
        song_video_id text NOT NULL DEFAULT '',
        dance_video_id text NOT NULL,
        problem text NOT NULL,
        by_person boolean NOT NULL DEFAULT false,
        tries integer NOT NULL DEFAULT 0,
        fixed_at timestamptz,
        found_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (song_video_id, dance_video_id, problem)
      );
      CREATE INDEX IF NOT EXISTS dance_problems_video_idx ON dance_problems (dance_video_id);
      CREATE TABLE IF NOT EXISTS dance_mirrors (
        dance_video_id text PRIMARY KEY,
        mirrored boolean NOT NULL
      );
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS scans integer NOT NULL DEFAULT 1;
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS first_learned_at timestamptz;
      ALTER TABLE learned_choreography ADD COLUMN IF NOT EXISTS votes jsonb;
      UPDATE learned_choreography SET first_learned_at = learned_at WHERE first_learned_at IS NULL;
    `,
  },
  {
    // D-158: the operator's own groups of finished dance songs (by the song, not its video), and
    // karaoke videos a person said are another song than the finished one they look like.
    id: '041_dance_songs',
    sql: `
      CREATE TABLE IF NOT EXISTS dance_song_tags (
        song_key text NOT NULL,
        tag text NOT NULL,
        PRIMARY KEY (song_key, tag)
      );
      CREATE TABLE IF NOT EXISTS dance_songs_apart (
        song_video_id text PRIMARY KEY
      );
    `,
  },
  {
    // D-168: what the program tried by itself for a song that is stuck, so that it is not done over and over.
    id: '042_dance_repairs',
    sql: `
      CREATE TABLE IF NOT EXISTS dance_repairs (
        song_video_id text NOT NULL,
        step text NOT NULL,
        failed boolean NOT NULL DEFAULT false,
        tried_at timestamptz NOT NULL,
        again_at timestamptz NOT NULL,
        PRIMARY KEY (song_video_id, step)
      );
    `,
  },
  {
    // D-177: the popularity chart of a country (rank, song, singer), and the videos found for chart songs no registered channel lists.
    id: '043_karaoke_charts',
    sql: `
      CREATE TABLE IF NOT EXISTS karaoke_charts (
        country text PRIMARY KEY,
        source text NOT NULL,
        songs jsonb NOT NULL,
        fetched_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS karaoke_chart_finds (
        country text NOT NULL,
        song_key text NOT NULL,
        video jsonb,
        tried_at timestamptz NOT NULL,
        PRIMARY KEY (country, song_key)
      );
    `,
  },
  {
    // D-180: the names of everything the registered channels uploaded, to find older chart songs (read again within 30 days).
    id: '044_channel_titles',
    sql: `
      CREATE TABLE IF NOT EXISTS channel_titles (
        video_id text PRIMARY KEY,
        channel_id text NOT NULL,
        title text NOT NULL,
        title_key text NOT NULL,
        read_at timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS channel_titles_key ON channel_titles (title_key);
      CREATE TABLE IF NOT EXISTS channel_title_scans (
        channel_id text PRIMARY KEY,
        next_page text NOT NULL DEFAULT '',
        started_at timestamptz NOT NULL,
        done_at timestamptz,
        failed_at timestamptz
      );
    `,
  },
  {
    // D-181: what the operator said of a dance the program finished by itself (LinkReview in dance-learned.ts).
    id: '045_learned_links_review',
    sql: `
      ALTER TABLE learned_song_links ADD COLUMN IF NOT EXISTS review text NOT NULL DEFAULT '';
      ALTER TABLE learned_song_links ADD COLUMN IF NOT EXISTS review_at timestamptz;
    `,
  },
  {
    // D-186: before D-179 the look called whole bodies cut off, and what was looked at once is not
    // looked at again. Those looks are forgotten, so the videos are looked at with today's rules.
    // What a person said (solo, verdict) stays.
    id: '046_dance_finds_look_again',
    sql: `
      UPDATE dance_finds SET look = NULL, checks = NULL, looked_at = NULL
       WHERE look IN ('body_hidden', 'dancer_size') AND solo IS NULL AND looked_at < '2026-12-26T22:16:00Z';
    `,
  },
  {
    // D-187: looks that ended after a few pictures, or by a rule that is no more, are made again, and
    // starts guessed before a chance answer was told apart are heard again; the songs held for an O
    // or for want of a solo dance take their turn. What a person said, or visitors have, stays.
    id: '047_no_waiting_for_a_press',
    sql: `
      UPDATE dance_finds f SET look = NULL, checks = NULL, looked_at = NULL
       WHERE f.kind = 'dance' AND f.solo IS NULL AND f.verdict <> 'drop'
         AND (f.look IN ('not_solo', 'unread', 'no_dancer') OR (f.look <> '' AND COALESCE((f.checks->>'pictures')::numeric, 0) < 12));
      UPDATE dance_finds f SET sound = ''
       WHERE f.kind = 'dance' AND f.solo IS NULL AND f.verdict = '' AND f.sound = 'guess'
         AND NOT EXISTS (SELECT 1 FROM learned_song_links l WHERE l.dance_video_id = f.dance_video_id AND l.song_video_id = f.song_video_id AND l.timing_confirmed);
      UPDATE song_work SET status = 'waiting', reason = '' WHERE status = 'held' AND reason IN ('check', 'timing', 'no_solo', 'no_moves');
    `,
  },
  {
    // D-189: every scan from its start, so that one that was stopped is seen too.
    id: '048_scan_log',
    sql: `
      CREATE TABLE scan_log (
        id bigserial PRIMARY KEY,
        song_video_id text NOT NULL DEFAULT '',
        dance_video_id text NOT NULL,
        title text NOT NULL DEFAULT '',
        started_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        result text NOT NULL DEFAULT 'running',
        score integer,
        reason text NOT NULL DEFAULT '',
        pass integer NOT NULL DEFAULT 1,
        seconds integer NOT NULL DEFAULT 0,
        scores jsonb NOT NULL DEFAULT '[]'::jsonb
      );
    `,
  },
  {
    // D-190: the looks before could not tell a dancer seen from behind from one facing the camera.
    // Videos nobody has decided on, and that were not scanned, are looked at once more.
    id: '049_dance_finds_look_for_backs',
    sql: `
      UPDATE dance_finds f SET look = NULL, checks = NULL, looked_at = NULL
       WHERE f.kind = 'dance' AND f.solo IS NULL AND f.verdict = '' AND f.look IN ('', 'body_hidden', 'dancer_size', 'camera_cuts')
         AND NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = f.dance_video_id);
    `,
  },
  {
    // D-193: music videos were missed when a name was spaced differently or written in another
    // script: songs that got none are looked for once more.
    id: '050_dance_finds_music_videos_again',
    sql: `
      UPDATE dance_find_songs s SET mv_looked_at = NULL
       WHERE mv_looked_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = s.song_video_id AND f.kind = 'mv');
    `,
  },
  {
    // D-199: a guessed start is settled by hearing both videos from beginning to end, once.
    id: '051_dance_finds_heard_whole',
    sql: 'ALTER TABLE dance_finds ADD COLUMN IF NOT EXISTS heard_whole boolean NOT NULL DEFAULT false;',
  },
  {
    // D-200: what is next for each dance song, who does it and since when; and the videos nothing came of in time.
    id: '052_dance_duties',
    sql: `
      CREATE TABLE IF NOT EXISTS dance_duties (
        song_video_id text PRIMARY KEY,
        who text NOT NULL,
        step text NOT NULL,
        video_id text NOT NULL DEFAULT '',
        since timestamptz NOT NULL,
        ran real NOT NULL DEFAULT 0,
        idle real NOT NULL DEFAULT 0,
        told_at timestamptz
      );
      CREATE TABLE IF NOT EXISTS dance_aside (
        song_video_id text NOT NULL,
        dance_video_id text NOT NULL,
        step text NOT NULL,
        at timestamptz NOT NULL,
        until timestamptz NOT NULL,
        PRIMARY KEY (song_video_id, dance_video_id)
      );
    `,
  },
  {
    // D-201: how often the laptop began with a duty. Videos laid aside by the clock alone, that nobody ever looked at, come back.
    id: '053_dance_duties_begun',
    sql: `
      ALTER TABLE dance_duties ADD COLUMN IF NOT EXISTS begun integer NOT NULL DEFAULT 0;
      DELETE FROM dance_aside a WHERE a.step = 'look' AND EXISTS (
        SELECT 1 FROM dance_finds f WHERE f.song_video_id = a.song_video_id AND f.dance_video_id = a.dance_video_id AND f.look IS NULL AND f.checks IS NULL
      );
    `,
  },
  {
    // D-203: what spent the searches of a day; and the daily check that follows every dance song to its end.
    id: '054_usage_work_factory_checks',
    sql: `
      CREATE TABLE IF NOT EXISTS api_usage_work (
        day text NOT NULL,
        provider text NOT NULL,
        work text NOT NULL,
        searches integer NOT NULL DEFAULT 0,
        lookups integer NOT NULL DEFAULT 0,
        PRIMARY KEY (day, provider, work)
      );
      CREATE TABLE IF NOT EXISTS factory_checks (
        day text NOT NULL,
        build text NOT NULL DEFAULT '',
        at timestamptz NOT NULL,
        songs integer NOT NULL,
        wrong jsonb NOT NULL DEFAULT '[]',
        PRIMARY KEY (day, build)
      );
    `,
  },
  {
    // D-206: singers were read together with the maker's name ("TWICE 싱잇 노래방, Singit Karaoke") and
    // a song written in two ways had to be named in both: what was searched for in vain is searched for once more.
    id: '055_dance_search_again_with_right_names',
    sql: `
      UPDATE dance_find_songs s SET mv_looked_at = NULL
       WHERE mv_looked_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = s.song_video_id AND f.kind = 'mv');
      DELETE FROM dance_repairs r
       WHERE (r.step = 'find_mv' AND NOT EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = r.song_video_id AND f.kind = 'mv'))
          OR (r.step IN ('find', 'find_words') AND NOT EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = r.song_video_id AND f.kind = 'dance' AND f.verdict <> 'drop' AND f.fit IN ('fits', 'unknown')));
      UPDATE dance_find_songs s SET solo_looked_at = NULL
       WHERE solo_looked_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = s.song_video_id AND f.kind = 'dance' AND f.verdict <> 'drop' AND f.fit IN ('fits', 'unknown'));
    `,
  },
  {
    // D-212: a karaoke video in place of one that does not play was searched for without the song's
    // name when it is a word dance videos share ("SOLO"): what was looked for in vain is looked for once more.
    id: '056_karaoke_videos_again_by_name',
    sql: "DELETE FROM dance_repairs WHERE step IN ('swap', 'swap_words');",
  },
  {
    // D-216: what is still a guess is heard from beginning to end once more, the music video with it, now that this settles it.
    id: '057_guessed_starts_heard_again',
    sql: "UPDATE dance_finds SET heard_whole = false WHERE verdict = 'use' AND by_program AND sound = 'guess';",
  },
  {
    // D-217: how long a channel's video is, and which songs the program took from a channel by itself.
    id: '058_channel_songs_by_themselves',
    sql: `
      ALTER TABLE dance_inbox ADD COLUMN IF NOT EXISTS duration_sec real;
      ALTER TABLE song_work ADD COLUMN IF NOT EXISTS from_channel boolean NOT NULL DEFAULT false;
    `,
  },
  {
    // D-218: after 057 the laptop's window was still the one opened before it (from 21:07 to 21:53 UTC on 28 December) and
    // heard them the earlier way, which settles little. The window opened since knows the new way.
    id: '059_guessed_starts_heard_the_new_way',
    sql: "UPDATE dance_finds SET heard_whole = false WHERE verdict = 'use' AND by_program AND sound = 'guess';",
  },
  {
    // D-220: its moves of 95 points, made of several readings, gave way to one reading of 86. It is scanned again until it comes near.
    id: '060_dance_scanned_worse_is_scanned_again',
    // The two best ones still to be scanned again wait for a day, until the laptop's window has the new way: an earlier one would lose them too.
    sql: `
      UPDATE learned_choreography SET data = jsonb_set(data, '{quality,best}', '95')
        WHERE dance_video_id = '5PJoIfhdipw' AND learned_at >= '2026-12-28T19:00:00Z' AND jsonb_typeof(data->'quality') = 'object';
      INSERT INTO dance_aside (song_video_id, dance_video_id, step, at, until)
        SELECT l.song_video_id, l.dance_video_id, 'renew', now(), now() + interval '1 day'
          FROM learned_song_links l JOIN learned_choreography c ON c.dance_video_id = l.dance_video_id
          WHERE l.dance_video_id IN ('Smwnb_iQCUI', 'voqFOdresu8') AND l.timing_confirmed AND COALESCE((c.data->'quality'->>'reader')::numeric, 1) < 4
        ON CONFLICT (song_video_id, dance_video_id) DO NOTHING;
    `,
  },
  {
    id: '061_learned_summary_beside_the_moves',
    sql: `
      -- D-224: the moves of one dance are most of a megabyte, and reading two small values out of them
      -- unpacks all of it. Lists of all dances read these columns instead; the database keeps them right.
      ALTER TABLE learned_choreography
        ADD COLUMN quality jsonb GENERATED ALWAYS AS (data->'quality') STORED,
        ADD COLUMN fps text GENERATED ALWAYS AS (data->>'fps') STORED;
    `,
  },
  {
    // D-230: what visitors were offered as karaoke is none: a room filmed with a phone, a still picture without words,
    // and fans' sheets with the words in Latin letters only. Off the visitors' list; what was scanned stays.
    id: '062_wrong_karaoke_videos_off_the_list',
    sql: `
      INSERT INTO dance_blocked_videos (video_id, note) VALUES
        ('tTSJXhBctJY', 'D-230: a karaoke room filmed with a phone'),
        ('OwOniPVc4JU', 'D-230: a still picture, no words to sing'),
        ('XLmTGa_UVEQ', 'D-230: words in Latin letters only'),
        ('-sZzimrlVXg', 'D-230: words in Latin letters only')
      ON CONFLICT (video_id) DO NOTHING;
    `,
  },
  {
    id: '063_wrong_karaoke_videos_are_not_taken_again',
    sql: `
      -- D-225: linked as karaoke videos though they are none (fans' lyrics in other alphabets, the bare
      -- album picture, a room filmed by phone), each looked at on 29 December 2026; the operator had them
      -- changed. They are refused for good, and the server looks for real ones as if it had not tried yet.
      INSERT INTO playback_reports (video_id, country, blocked_count, last_blocked_at, last_code, updated_at, blocked_reporters)
        SELECT id, 'KR', 1, now(), 'NOT_KARAOKE', now(), 2
          FROM unnest(ARRAY['tTSJXhBctJY', 'OwOniPVc4JU', 'XLmTGa_UVEQ', '-sZzimrlVXg', 'AOsmLavIHkg', '0HLVE3fxTew', 'xjNEqeffpEo', 'XlD1VSnp76o', 'u4L6RtcdXAw', 'bK2Zbq7esgQ', '4R3W7TxlcDY', 'JBawmRT8I2Y', 'ELYP9TqLtyY', 'wTiPr5dBsKs']) AS wrong(id)
          WHERE EXISTS (SELECT 1 FROM dance_find_songs s WHERE s.song_video_id = wrong.id)
        ON CONFLICT (video_id, country) DO UPDATE SET blocked_count = playback_reports.blocked_count + 1, last_blocked_at = EXCLUDED.last_blocked_at, last_code = EXCLUDED.last_code, updated_at = EXCLUDED.updated_at, blocked_reporters = 2;
      DELETE FROM dance_repairs r USING playback_reports p WHERE p.video_id = r.song_video_id AND p.last_code = 'NOT_KARAOKE' AND r.step IN ('swap', 'swap_words');
      UPDATE dance_find_songs s SET swap_looked_at = NULL FROM playback_reports p WHERE p.video_id = s.song_video_id AND p.last_code = 'NOT_KARAOKE';
    `,
  },
  {
    id: '064_karaoke_videos_a_person_vouched_for',
    sql: `
      -- D-231: every karaoke video passes one gate before the program uses it. A video nothing vouches
      -- for passes only when the operator said that it is one. ("None" is the NOT_KARAOKE report.)
      CREATE TABLE karaoke_said (
        video_id text PRIMARY KEY,
        said_at timestamptz NOT NULL DEFAULT now()
      );
      -- The same for a dance: the program marks dances solo too (to be scanned), so a person's word is kept apart.
      ALTER TABLE dance_finds ADD COLUMN said boolean NOT NULL DEFAULT false;
      -- Dances visitors get though nobody looked at them, timed them or sent them on: looked at first.
      UPDATE dance_finds SET verdict = '', decided_at = NULL
       WHERE kind = 'dance' AND verdict = 'use' AND NOT by_program AND look IS NULL AND sound = '' AND solo IS NULL
         AND NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = dance_finds.dance_video_id);
      -- "Liar Liar" (OH MY GIRL) was changed for "Oh My", another song: it goes back and waits for its own.
      UPDATE dance_finds f SET song_video_id = 'u4L6RtcdXAw', sound = '', offset_sec = 0, sections = '[]' WHERE f.song_video_id = 'owLidXNEJbU'
         AND EXISTS (SELECT 1 FROM dance_find_songs WHERE song_video_id = 'u4L6RtcdXAw' AND hidden)
         AND NOT EXISTS (SELECT 1 FROM dance_finds o WHERE o.song_video_id = 'u4L6RtcdXAw' AND o.dance_video_id = f.dance_video_id);
      UPDATE song_work SET song_video_id = 'u4L6RtcdXAw' WHERE song_video_id = 'owLidXNEJbU'
         AND EXISTS (SELECT 1 FROM dance_find_songs WHERE song_video_id = 'u4L6RtcdXAw' AND hidden) AND NOT EXISTS (SELECT 1 FROM song_work WHERE song_video_id = 'u4L6RtcdXAw');
      UPDATE dance_find_songs SET hidden = true WHERE song_video_id = 'owLidXNEJbU' AND EXISTS (SELECT 1 FROM dance_find_songs WHERE song_video_id = 'u4L6RtcdXAw' AND hidden);
      UPDATE dance_find_songs SET hidden = false, swap_looked_at = NULL WHERE song_video_id = 'u4L6RtcdXAw' AND EXISTS (SELECT 1 FROM dance_find_songs WHERE song_video_id = 'owLidXNEJbU' AND hidden);
      DELETE FROM dance_repairs WHERE song_video_id = 'u4L6RtcdXAw' AND step IN ('swap', 'swap_words');
    `,
  },
  {
    // D-233: karaoke videos and dances are looked for in the names of the known channels' videos first.
    id: '065_lists_first',
    sql: `
      ALTER TABLE channel_titles ADD COLUMN IF NOT EXISTS flat text;
      ALTER TABLE channel_titles ALTER COLUMN title_key SET DEFAULT '';
      DROP INDEX IF EXISTS channel_titles_key;
      CREATE INDEX IF NOT EXISTS channel_titles_channel ON channel_titles (channel_id);
      ALTER TABLE channel_title_scans ADD COLUMN IF NOT EXISTS newest_at timestamptz;
      ALTER TABLE karaoke_chart_finds ADD COLUMN IF NOT EXISTS searched boolean NOT NULL DEFAULT true;
      -- Channels of one person dancing, chosen by the operator on 2026-12-29. checked_at stays empty: read at the first round. A new, empty site starts without channels.
      INSERT INTO dance_channels (channel_id, title) SELECT channel_id, title FROM (VALUES
        ('UCIda6ijXAcziDMH1saI-3dg', 'imlisarhee'),
        ('UCbz4D5yuRu_f0h7xTOMGelw', 'Kristallisya Johanes'),
        ('UCE8NT4ZmlI1AJO9t5tsnd5w', '유경시'),
        ('UCeU2BHh5BQVMRfc6-ZRXgNw', '초영 CHOYOUNG'),
        ('UCwAyD6gGhaZvPuUgWREYm-Q', '신체리 CHERRI SHIN'),
        ('UCogwh7EWCPAITv2DJS_1-6w', 'injeolknee')) AS chosen (channel_id, title)
       WHERE EXISTS (SELECT 1 FROM dance_channels)
      ON CONFLICT (channel_id) DO NOTHING;
      -- What the old ways did not find is no answer to the new ones.
      DELETE FROM karaoke_chart_finds WHERE video IS NULL OR video = 'null'::jsonb;
      DELETE FROM dance_repairs WHERE step IN ('swap', 'swap_words', 'find', 'find_words');
      UPDATE dance_find_songs SET swap_looked_at = NULL, solo_looked_at = NULL WHERE NOT hidden
         AND NOT EXISTS (SELECT 1 FROM learned_song_links l WHERE l.song_video_id = dance_find_songs.song_video_id AND l.timing_confirmed);
      UPDATE dance_inbox SET song_searched_at = NULL WHERE status = 'no_song' AND song_miss <> '';
      -- "No match" by the sound was also written of videos that merely did not play, and of songs whose karaoke video was not the song: heard once more.
      UPDATE dance_finds SET sound = '', heard_whole = false WHERE sound = 'none' AND verdict = '';
    `,
  },
  {
    // D-237: a finished dance is one that was checked, not one that nobody had an objection to.
    id: '066_finished_means_checked',
    sql: `
      -- Starts given to visitors before anybody or anything had to check them count as "a person said so"
      -- though no person did. They are the program's from now on, and are heard from beginning to end.
      -- Where the sound was heard again later, what it said then is the start.
      UPDATE dance_finds f SET verdict = 'use', by_program = true, sound = 'guess', heard_whole = false, decided_at = now(),
             offset_sec = CASE WHEN f.sound = '' THEN l.offset_sec ELSE f.offset_sec END
        FROM learned_song_links l
       WHERE l.song_video_id = f.song_video_id AND l.dance_video_id = f.dance_video_id AND l.timing_confirmed AND l.review = '' AND l.review_at IS NULL AND f.kind = 'dance' AND f.verdict <> 'drop';
      UPDATE learned_song_links l SET review = 'wait', review_at = now(), offset_sec = COALESCE((SELECT f.offset_sec FROM dance_finds f WHERE f.song_video_id = l.song_video_id AND f.dance_video_id = l.dance_video_id AND f.verdict = 'use'), l.offset_sec)
       WHERE l.timing_confirmed AND l.review = '' AND l.review_at IS NULL;
      -- One of a group was followed, and nobody watched whether it stayed the same person: scanned again before visitors get it.
      UPDATE learned_song_links l SET timing_confirmed = false FROM learned_choreography c
       WHERE c.dance_video_id = l.dance_video_id AND l.timing_confirmed AND COALESCE((c.quality->>'crowd')::numeric, 0) > 0 AND c.quality->>'mixed' IS NULL;
      -- ELEVEN: the arrangement of a festival, its last chorus half a minute later (compared on 30 December 2026). The dance to the ordinary one is scanned already.
      UPDATE dance_finds SET verdict = 'drop', by_program = false, reasons = '{other}', note = 'D-237: 축제용 편곡이라 끝부분이 약 30초 늦음', sound = 'drift', decided_at = now() WHERE song_video_id = 'ly-Ob4q53DI' AND dance_video_id = 'mcmbvd4fHXg';
      UPDATE learned_song_links SET timing_confirmed = false WHERE song_video_id = 'ly-Ob4q53DI' AND dance_video_id = 'mcmbvd4fHXg';
      UPDATE dance_finds SET solo = true, heard_whole = false WHERE dance_video_id = 'CLetzk-BCGc' AND solo = false;
      -- La Vie en Rose: the dance of one person was one point short; it is read once more.
      UPDATE learned_song_links SET review = 'scan', review_at = now() WHERE song_video_id = 'AzvulNBaqDs' AND dance_video_id = 'jKW45gG_pBQ' AND NOT timing_confirmed;
    `,
  },
  {
    // D-238: 뱅뱅뱅 got the moves of a workout before a mirror on 30 December, as the laptop scanned what the gate refuses.
    id: '067_mirror_is_no_dance',
    sql: `
      UPDATE learned_song_links SET timing_confirmed = false WHERE song_video_id = 'E3G_UpkVEDw' AND dance_video_id = 'u7qMTX2gj1E' AND review <> '';
      UPDATE dance_finds SET verdict = 'drop', reasons = '{other}', note = 'D-238: 거울 앞에서 뒤돌아 추는 다이어트댄스라 프로그램이 뺌', decided_at = now()
       WHERE song_video_id = 'E3G_UpkVEDw' AND dance_video_id = 'u7qMTX2gj1E' AND (by_program OR verdict = '');
    `,
  },
  {
    // D-239: taken off as another arrangement on the word of the backing track alone.
    id: '068_dances_taken_off_by_mistake',
    sql: `
      WITH back AS (
        UPDATE dance_finds f SET verdict = 'use', by_program = true, sound = 'guess', heard_whole = false, reasons = '{}', note = '', decided_at = now()
         WHERE f.kind = 'dance' AND f.verdict = 'drop' AND f.note IN ('노래와 편곡이 달라 프로그램이 뺌', 'taken off by the program: another arrangement') RETURNING f.song_video_id, f.dance_video_id, f.offset_sec
      )
      UPDATE learned_song_links l SET timing_confirmed = true, offset_sec = back.offset_sec, review = 'wait', review_at = now() FROM back
       WHERE l.song_video_id = back.song_video_id AND l.dance_video_id = back.dance_video_id AND l.review NOT IN ('back', 'scan', 'poor')
         AND NOT EXISTS (SELECT 1 FROM learned_song_links o WHERE o.song_video_id = l.song_video_id AND o.timing_confirmed);
    `,
  },
  {
    // D-241: karaoke videos come from KY's channel only. What was looked for in any channel is looked for again there. No song, dance or decision is touched.
    id: '069_karaoke_channel',
    sql: `
      DELETE FROM dance_repairs WHERE step IN ('list', 'swap', 'swap_words');
      DELETE FROM karaoke_chart_finds WHERE video->>'channelId' IS DISTINCT FROM 'UCDqaUIUSJP5EVMEI178Zfag';
    `,
  },
  {
    // D-242: songs of OH MY GIRL were changed for "Oh My", another song. Each goes back with its own dances and waits for its own video.
    id: '070_oh_my_girl_songs_go_back',
    sql: `
      CREATE TEMP TABLE going_back ON COMMIT DROP AS
        SELECT s.song_video_id AS id, v.names FROM (VALUES ('Q50HufjFI4Q', 'liar|라이어'), ('erELiKC549w', '발짝')) AS v(id, names)
          JOIN dance_find_songs s ON s.song_video_id = v.id AND s.hidden
         WHERE EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = 'owLidXNEJbU' AND f.title ~* v.names);
      UPDATE dance_finds f SET song_video_id = b.id, sound = '', offset_sec = 0, sections = '[]', verdict = CASE WHEN f.verdict = 'drop' THEN 'drop' ELSE '' END, by_program = false
        FROM going_back b WHERE f.song_video_id = 'owLidXNEJbU' AND f.title ~* b.names
         AND NOT EXISTS (SELECT 1 FROM dance_finds o WHERE o.song_video_id = b.id AND o.dance_video_id = f.dance_video_id);
      UPDATE dance_find_songs s SET hidden = false, swap_looked_at = NULL FROM going_back b WHERE s.song_video_id = b.id;
      UPDATE song_work SET song_video_id = (SELECT b.id FROM going_back b WHERE NOT EXISTS (SELECT 1 FROM song_work w WHERE w.song_video_id = b.id) ORDER BY b.id LIMIT 1)
       WHERE song_video_id = 'owLidXNEJbU' AND EXISTS (SELECT 1 FROM going_back b WHERE NOT EXISTS (SELECT 1 FROM song_work w WHERE w.song_video_id = b.id));
      DELETE FROM dance_repairs r USING going_back b WHERE r.song_video_id = b.id AND r.step IN ('list', 'swap');
      UPDATE dance_find_songs SET hidden = true WHERE song_video_id = 'owLidXNEJbU' AND EXISTS (SELECT 1 FROM going_back);
    `,
  },
  {
    // D-244: karaoke videos of all the makers' channels again. What was looked for in KY's channel alone is looked for again. No song, dance or decision is touched.
    id: '071_karaoke_makers_again',
    sql: `
      DELETE FROM dance_repairs WHERE step IN ('list', 'swap');
      DELETE FROM karaoke_chart_finds WHERE video IS NULL OR video = 'null'::jsonb;
    `,
  },
  {
    // D-251: how often the makers' videos were watched orders the songs of the songbook.
    id: '072_channel_title_views',
    sql: `
      ALTER TABLE channel_titles ADD COLUMN IF NOT EXISTS views bigint;
      ALTER TABLE channel_titles ADD COLUMN IF NOT EXISTS views_at timestamptz;
    `,
  },
];

export async function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Promise<string[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  const done = new Set((await db.query<{ id: string }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  const applied: string[] = [];
  for (const migration of migrations) {
    if (done.has(migration.id)) continue;
    // Each migration is atomic: either all of its statements apply, or none.
    try {
      await db.tx(async (tx) => {
        await tx.exec(migration.sql);
        await tx.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
      });
    } catch (error) {
      throw new Error(`Migration ${migration.id} failed: ${(error as Error).message}`, { cause: error });
    }
    applied.push(migration.id);
  }
  return applied;
}
