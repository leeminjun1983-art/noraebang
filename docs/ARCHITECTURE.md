# 구조 설계서 (ARCHITECTURE)

기준 문서: 「글로벌 스마트 노래방 플랫폼 — 통합 개발 작업지시서 v2.0」.
이 문서는 전체 구조와 모듈별 구현 계획·테스트 기준을 설명합니다. 각 모듈의 **현재 구현 상태**는
자동 생성 문서 [TEST_REPORT.md](./TEST_REPORT.md)와 [PROGRESS.md](./PROGRESS.md)가 기준입니다.
이 문서에 "계획"이라고 적힌 부분은 아직 만들어지지 않은 설계입니다.

## 1. 한눈에 보기

```
┌──────────── 브라우저 ────────────┐        ┌────────────── 서버 (Node.js 프로세스 1개) ──────────────┐
│ apps/web   사용자 화면            │  HTTP  │ apps/server                                            │
│  (휴대폰·PC·TV·차량·리모컨)       │ ─────▶ │  /api/*      공개 API · 관리자 API                      │
│ apps/admin 관리자 화면 (/admin/)  │  WS    │  /ws         룸 실시간 통신                             │
│                                   │ ◀────▶ │  /           apps/web 정적 파일                         │
│ YouTube 공식 IFrame 플레이어      │        │  /admin/     apps/admin 정적 파일                       │
└───────────────────────────────────┘        │  PostgreSQL (없으면 내장 DB PGlite)                     │
                                             └───────┬────────────────────────────────────────────────┘
                                                     │ (서버에서만 호출, API 키는 환경변수)
                                                     ▼
                                             YouTube Data API v3 (검색)
```

- **운영 시 프로세스는 하나**입니다. `apps/server`가 API, 실시간 통신, 사용자 화면, 관리자 화면을 모두 제공합니다.
- 사용자 화면과 관리자 화면은 Next.js **정적 내보내기** 결과물입니다. 서버 없이 CDN에 올릴 수도 있습니다.
- 영상은 항상 **YouTube 공식 IFrame 플레이어**로 재생합니다. 영상·음원을 서버가 가져오거나 가공하지 않습니다. (예외: D-120, 관리자 컴퓨터에서 공유한 탭 소리로 안무 시간만 찾음. 소리는 저장·전송하지 않음)
- 외부 API 키와 관리자 비밀번호는 **환경변수**로만 받습니다 (`.env.example` 참고). 저장소에는 넣지 않습니다.

## 2. 폴더 구조

```
apps/
  web/        사용자 화면 (Next.js, Tailwind, zustand)
  admin/      관리자 화면 (Next.js, /admin 경로)
  server/     API · 실시간 통신 · 정적 파일 제공 (Fastify, ws, PostgreSQL)
packages/     모듈별 독립 패키지 (@gk/*) — 아래 4장 참고
tests/
  unit/ integration/ e2e/ visual/     자동 테스트
  support/                            테스트 도구 (테스트 서버, 가짜 YouTube 플레이어, 화면 검사 도구)
  device-checklists/results.json      실기기 검사 결과 기록
docs/         문서 (이 폴더)
scripts/      빌드·개발·검수 실행 스크립트
reports/      검수 결과물 (qa/latest.json 은 관리자 화면에 표시)
```

패키지는 빌드 없이 TypeScript 소스를 그대로 가져다 씁니다 (`exports: { ".": "./src/index.ts" }`).
모든 패키지는 `공개 인터페이스(src/index.ts)`, `데이터 모델`, `오류 코드`, `테스트(*.test.ts)`를 가집니다.

## 3. 공통 설계 원칙

| 주제 | 설계 |
| --- | --- |
| 모듈 독립성 | 모듈은 `@gk/shared-types`(영상 모델, 오류 기반, 유틸)에만 공통으로 의존합니다. 화면(apps)이 모듈을 조립합니다. |
| 오류 처리 | 모든 오류는 `AppError(code, message, {status, module, retryable})`. 서버는 `{ error: { code, message, status } }` 형식으로 응답하고, 화면은 코드로 번역 문구를 고릅니다. |
| 입력 검증 | 서버는 모든 API 입력을 zod 스키마로 검증합니다. 브라우저 쪽 코드에는 검증 라이브러리를 싣지 않습니다(용량). 공유 패키지는 브라우저용 가벼운 검사(`@gk/settings/public`, `@gk/shared-types`)와 서버용 스키마(`…/schemas`)를 나눠 제공합니다. |
| 다국어 | 주소가 언어를 정합니다(`/ko/…`, `/en/…`). `/`는 저장된 선택 → 브라우저 언어 순으로 이동합니다. 번역이 없는 문구는 영어로 대체합니다. 번역 키 누락은 테스트로 막습니다. |
| 스킨 | 스킨은 데이터(디자인 토큰)입니다 → CSS 변수 → Tailwind 색상 이름. 화면 코드는 색상 값을 직접 쓰지 않으므로 스킨을 바꿔도 기능 코드는 그대로입니다. 글자 대비(WCAG AA)는 자동 검사합니다. |
| 화면 크기 | 크기 단위는 rem입니다. TV·차량 화면은 루트 글자 크기를 화면 폭에 맞춰 키워 전체가 함께 커집니다. |
| 설정 | 운영자 설정은 DB의 `settings` 테이블(키별 JSON). 저장할 때와 읽을 때 모두 검증하고, 잘못된 값은 저장을 거부하거나 기본값으로 동작합니다. 변경은 `audit_log`에 남습니다. |
| 개인정보 | 회원가입이 없습니다. 사용자 설정·즐겨찾기·기록은 브라우저(localStorage)에만 저장합니다. 오류 보고에는 닉네임·검색어·토큰을 넣지 않고, 서버에서도 한 번 더 지웁니다. |
| 호환성 | 오래된 TV 브라우저를 고려해 최신 문법(예: 정규식 look-behind)을 클라이언트 코드에 쓰지 않습니다. |

## 4. 모듈과 패키지

상태 표시: ✅ 구현·검증됨 / 🔨 일부 구현 / 📝 계획(미구현). 정확한 판정은 TEST_REPORT.md를 따릅니다.

| 모듈 | 패키지 / 위치 | 단계 | 상태 |
| --- | --- | --- | --- |
| M01 국가·언어 | `@gk/i18n`, `apps/web/src/shell` | 1 | 🔨 (영어·한국어 2개 언어. 나머지 15개 언어는 6단계) |
| M02 검색 | `@gk/search`, `apps/server`, `apps/web/src/features/search` | 2 | ✅ (자동 테스트는 샘플 데이터 기준. 실제 YouTube 검색은 API 키가 있어야 확인됨 — X-M02-01) |
| M03 재생 | `@gk/youtube-player`, `apps/web/src/features/player` | 2 | ✅ (자동 테스트는 가짜 플레이어 기준. 실제 재생은 실기기 검사 항목 D-M03-01~04) |
| M04 예약 | `@gk/queue`, `apps/web/src/state/session.ts`, `apps/server` | 2, 4 | ✅ (혼자 부를 때는 브라우저가, 룸에서는 서버가 같은 규칙으로 판정) |
| M05 가사 | `@gk/lyrics`, `apps/server`, `apps/web/src/features/lyrics` | 3 | ✅ (내장 전통곡 7곡 + 운영자 등록 가사. 상용 곡 가사는 라이선스 계약이 있어야 함 — X-M05-01) |
| M06 발음 가사 | `@gk/pronunciation`, `apps/server`, `apps/web/src/features/lyrics` | 3 | ✅ (변환기 6종. 그 밖의 언어 쌍은 "미지원"으로 표시하고 원문만 보여 줌) |
| M07 TV·QR 리모컨 | `@gk/tv-remote`, `@gk/rooms`, `apps/web/src/features/tv`, `apps/web/src/features/room` | 4 | ✅ (실제 TV·휴대폰 확인은 실기기 검사) |
| M08 룸 | `@gk/rooms`, `apps/server`, `apps/web/src/state/room.ts` | 4 | ✅ (서버 한 대 기준) |
| M09 휴대폰 마이크(실험) | `@gk/microphone`, `apps/web/src/features/mic`, `apps/web/src/state/microphone.ts` | 6 | ✅ (실제 지연·하울링은 실기기 검사, 다른 통신망 간 연결은 TURN 서버 필요) |
| M10 차량 모드 | `@gk/car-mode`, `apps/web/src/features/car` | 6 | ✅ (차량 블루투스 출력·잠금 화면 동작은 실기기 검사) |
| M11 스킨 | `@gk/themes`, `@gk/ui` | 1, 4 | ✅ (TV 전용 배치 포함) |
| M12 댄스 코치 | `@gk/dance-coach`, `apps/web/src/features/dance`, `apps/server/src/services/dance.ts` | 5 | ✅ (실제 곡 안무는 외부 설정 필요, 실제 카메라는 실기기 검사) |
| M13 댄스 캐릭터 | `@gk/dance-characters` | 5 | ✅ (저사양 기기 성능은 실기기 검사) |
| M14 관리자 | `apps/admin`, `@gk/settings`, `apps/server` | 1~7 | 🔨 (인증·설정·이력·검수 결과·오류·사용량·노래 검색·가사·발음 가사. 댄스 코치, 광고·홍보) |
| M15 광고 | `@gk/advertising`, `apps/web/src/components/AdSlot.tsx`, `apps/admin/src/sections/Ads.tsx` | 6 | ✅ (자체 홍보. 외부 광고 제공자는 외부 설정 필요) |
| M16 자동 검수 | `@gk/quality-check`, `scripts/qa-*.ts`, `tests/` | 1~7 | ✅ (기능이 늘 때마다 테스트 추가) |
| M17 사용자 설정 | `@gk/user-prefs`, `apps/web/src/state`, `apps/web/src/features/library` | 1~2 | ✅ (설정 저장·초기화, 즐겨찾기, 최근 재생·최근 검색) |
| M18 오류·성능·보안 | `apps/server`, `apps/web/src/lib` | 1 | ✅ |
| M19 배포·버전 | `scripts/`, `apps/server` | 1, 7 | 🔨 (버전·상태 API·필수 설정 검사 완료. 컨테이너·자동 빌드는 7단계) |

## 5. 모듈별 구현 계획과 테스트 기준

테스트 기준은 기능 등록부의 기능 번호입니다 ([REQUIREMENTS.md](./REQUIREMENTS.md)). 기능 번호가 붙은
테스트가 통과해야 완료로 인정하며, 사용자가 보는 기능은 브라우저 테스트 통과가 필수입니다.

### M01 국가·언어 (`@gk/i18n`) — 테스트 기준 F-M01-01~05
- 공개 인터페이스: `LOCALES`, `matchLocale()`, `parseAcceptLanguage()`, `guessCountry()`, `createTranslator()`, `getMessages()`.
- 데이터: `locales/<언어>.json` (키 → 문구). 영어가 기준이며 다른 언어는 키가 모두 있어야 합니다.
- 동작: 브라우저 언어 우선. 국가 추정(CDN 헤더 → 시간대 → 브라우저 언어)은 검색 우선순위에만 쓰고 사용자가 바꿀 수 있습니다.

### M02 검색 (`@gk/search`) — F-M02-01~12
- 공개 인터페이스(`@gk/search`): `SearchProvider`(제공자 공통 인터페이스), `planQueries()`(검색어 → 제공자 호출 계획), `classifyVideo()`(노래방 반주/가사/공식 MV/기타), `parseSongInfo()`(제목에서 곡명·가수 추정), `scoreVideos()`·`rankVideos()`(제외 규칙 적용 + 점수 계산), `runSearch()`(계획 → 호출 → 순위를 묶은 검색 한 번), `DEFAULT_SEARCH_RULES`, `DEFAULT_KEYWORD_PROFILES`.
- 나눠 내보내기: `@gk/search/api`(브라우저와 서버가 함께 쓰는 응답 형식과 검사 함수, 검증 라이브러리 없음), `@gk/search/server`(제공자 구현 — 서버에서만 사용), `@gk/search/schemas`(관리자 설정 검증용 zod 스키마).
- 제공자: `youtube`(YouTube Data API v3의 search.list + videos.list, 서버에서만 호출), `fixture`(자동 테스트 전용 샘플 데이터 — 운영 환경에서는 시작 거부), `oembed`(링크로 추가할 때 제목만 알아내는 보조 수단).
- 검색 한 번의 흐름: ① 검색어 정리(전각 문자를 일반 문자로, 제어 문자 제거, 100자 제한, 제공자의 검색 연산자 `|`·맨 앞 `-` 무력화) → ② 호출 계획("검색어 + 노래방 키워드" 먼저, 부족하면 "검색어 그대로") → ③ 호출마다 캐시 확인 → 하루 한도 확인 → 제공자 호출 → ④ 제외 규칙 → 유형 분류 → 점수 계산 → 정렬. 자세한 규칙은 DECISIONS D-018~D-020.
- 서버 API: `GET /api/search?q=&country=&limit=`, `GET /api/search/home?country=`(첫 화면의 빠른 검색어·인기곡·검색 상태), `GET /api/videos/:id?country=`(링크로 추가할 때 재생 가능 여부 확인). 관리자: `GET /api/admin/search/status`, `GET /api/admin/search/preview`(점수 내역이 보이는 순위 미리보기), `POST /api/admin/search/cache/clear`.
- 검색 상태: `ready`(정상) / `not_configured`(API 키 없음) / `quota_exceeded`(오늘 한도 소진) / `unknown`. 화면은 상태를 그대로 안내하고 "링크로 추가"를 대안으로 보여줍니다.
- 데이터: `search_cache`(제공자 답 캐시, 기본 24시간·최대 30일), `api_usage`(제공자별 하루 사용 단위).
- 설정(관리자 "노래 검색" 화면): `search.rules`(유형별 점수, 신뢰 채널, 제외 단어·채널, 길이 범위, 결과 수, 캐시 시간, 하루 한도), `search.keywordProfiles`(국가별 노래방 키워드·브랜드 키워드·가사 키워드·빠른 검색어).
- 오류 코드: `SEARCH_PROVIDER_NOT_CONFIGURED`, `SEARCH_QUOTA_EXCEEDED`, `SEARCH_PROVIDER_ERROR`, `SEARCH_QUERY_INVALID`, `SEARCH_VIDEO_NOT_FOUND`. 관리자가 검색 기능을 끄면 화면은 공개 설정(`features.search`)을 보고 검색창 대신 안내를 보여주고, API를 직접 부르면 공통 코드 `FEATURE_DISABLED`(403)로 거부합니다.
- 브랜드명(TJ, KY, JOYSOUND, DAM 등)은 검색 키워드로만 쓰며, 해당 회사의 DB와 연결됐다고 표시하지 않습니다. 검색 화면과 관리자 화면에 이 사실을 적어 둡니다.

### M03 재생 (`@gk/youtube-player`) — F-M03-01~07
- 공개 인터페이스: `loadYouTubeApi()`(공식 스크립트 불러오기), `createPlayerController()`(영상 싣기·재생·일시정지·위치 이동·위치 조회·재생 속도·다시 시도·정리, 상태 변화·끝남·오류 알림), `buildPlayerVars()`, `reducePlayerState()`(플레이어 이벤트 → 상태), `mapPlayerError()`.
- 상태: `idle` / `loading` / `cued` / `buffering` / `playing` / `paused` / `ended` / `blocked`(자동 재생 차단) / `error`.
- 자동 재생 차단 감지: 재생을 요청했는데 3.5초 안에 시작되지 않으면 `blocked`로 바꾸고 큰 재생 버튼을 보여줍니다.
- 오류 구분: 삭제·비공개(100), 다른 사이트 재생 금지·지역 제한(101/150), 잘못된 영상 번호(2), 재생 오류(5), 플레이어 설정 오류(153), 스크립트 불러오기 실패. 영상 자체의 문제면 다음 곡으로 넘기고, 불러오기 실패면 다시 시도를 안내합니다(DECISIONS D-024).
- 정책: 플레이어 필수 요소를 가리지 않고(화면 검사에서 플레이어 위에 다른 요소가 없는지 확인, 최소 크기 200×200), 추출·다운로드·광고 차단·지역 우회 기능을 만들지 않습니다.
- 오류 코드: `PLAYER_API_LOAD_FAILED`, `PLAYER_VIDEO_NOT_FOUND`, `PLAYER_EMBED_BLOCKED`, `PLAYER_INVALID_VIDEO`, `PLAYER_PLAYBACK_ERROR`, `PLAYER_CONFIG_ERROR`, `PLAYER_UNKNOWN_ERROR`.

### M04 예약 (`@gk/queue`) — F-M04-01~09
- 공개 인터페이스: 순수 함수 `applyQueueCommand(state, command)` → `{ ok: true, state, entry?, currentChanged }` 또는 `{ ok: false, state, error }`. 명령: `add`(끝에 / 다음 곡으로), `playNow`, `remove`, `move`, `playNext`, `jump`(대기 곡 바로 재생), `advance`(끝남·건너뛰기·오류로 다음 곡), `clear`, `updateSettings`, `describe`(영상 제목 보완). 그 밖에 `createQueueState()`, `sanitizeQueueState()`(저장된 값 복구), `queueStats()`.
- 데이터: `QueueEntry { id, video, addedBy { id, name }, addedAt }`, `QueueState { revision, phase(idle/playing/finished), current, items, settings { allowDuplicates, maxItems } }`. `revision`은 받아들인 변경마다 1씩 늘어, 화면이 놓친 변경을 알아챌 수 있게 합니다.
- 같은 곡이 끝난 것을 두 번 처리하지 않도록 `advance`는 "지금 재생 중인 항목 번호"가 맞을 때만 적용됩니다.
- 혼자 쓸 때는 브라우저가 이 함수를 실행하고 결과를 저장합니다(`apps/web/src/state/session.ts`, DECISIONS D-023). 룸(4단계)에서는 서버가 같은 함수를 실행하며, 동시에 들어온 요청의 순서는 서버가 정합니다.
- 오류 코드: `QUEUE_DUPLICATE`, `QUEUE_FULL`, `QUEUE_ITEM_NOT_FOUND`, `QUEUE_INVALID_MOVE`, `QUEUE_INVALID_VIDEO`, `QUEUE_STALE`.

### M05 가사 (`@gk/lyrics`) — F-M05-01~08
- 공개 인터페이스(`@gk/lyrics`): `parseLrc()`·`serializeLrc()`(LRC 형식 읽기·쓰기, 고칠 점은 경고 목록으로 돌려줌), `findActiveLine()`(재생 시간 → 지금 줄), `clampOffset()`, 읽기 표기 `parseRuby()`·`readLine()`·`stripRuby()`(일본어 가사의 `漢字《かんじ》`), 내장 가사 `BUILTIN_SONGS`·`findBuiltinLyrics()`, 응답 검사 `readLyricsResponse()`. 브라우저용 가벼운 입구는 `@gk/lyrics/client`(내장 가사 본문과 LRC 해석기를 싣지 않음).
- 데이터: `LyricsDocument { id, title, artist, language, synced, lines[{ timeMs | null, text }], source { kind(builtin/operator/provider), rights, attribution } }`. `rights`는 표시 근거 4종(`public-domain` 저작권 소멸 / `licensed` 계약 / `own-work` 직접 쓴 가사 / `open-license` 공개 라이선스)입니다. 근거와 출처 문구가 없는 가사는 저장도 표시도 하지 않습니다(DECISIONS D-029).
- 가사를 찾는 순서: ① 운영자가 그 영상에 연결해 둔 가사(등록한 가사 또는 내장 곡) → ② 가사 제공 업체(연결돼 있고 켜져 있을 때) → ③ 영상 제목에서 추정한 곡명이 내장 곡 이름과 정확히 일치. 어느 것도 아니면 `lyrics: null`이고 화면은 "가사 없음"을 안내하며 재생·예약은 그대로 동작합니다.
- 내장 가사: 저작권이 소멸한 전통곡 7곡(아리랑, Amazing Grace, Auld Lang Syne, Twinkle Twinkle Little Star, さくらさくら, 故郷, 茉莉花). 모두 시간 정보가 없어 "싱크 미지원"으로 표시합니다. 운영자가 `lyrics.config`로 끌 수 있습니다.
- 가사 제공 업체: 앱에 들어 있는 업체는 없습니다(계약 필요, X-M05-01). 꽂는 자리는 `LicensedLyricsProvider { id, name, find(query, signal) }`(`@gk/lyrics`)이고, 서버는 `apps/server/src/providers/lyrics-provider.ts`의 `connectLyricsProvider()`가 돌려주는 업체를 씁니다(지금은 항상 없음). 업체의 답은 `providerDocument()`가 검사하며(표시 근거·출처 문구·크기), 실패·시간 초과(4초)는 노래하는 사람에게 전달되지 않습니다. 업체의 가사와 발음 표기는 메모리에만 두고 DB에 쓰지 않습니다(DECISIONS D-038).
- 설정: `lyrics.config { builtinEnabled, providerEnabled }`.
- 싱크: 줄 단위. 시간 정보가 있는 가사는 재생 위치(0.2초마다 확인)에 맞는 줄을 강조하고 가운데로 옮깁니다. 영상별 보정값(±30초)은 브라우저에 저장합니다(`@gk/user-prefs`). 사용자가 직접 스크롤하면 4초 동안 자동 이동을 멈춥니다.
- 서버 API: `GET /api/lyrics?videoId=&title=&artist=` → `{ lyrics, matchedBy, pronunciation }`. `matchedBy`는 `video`(운영자 연결) / `provider`(제공 업체) / `title`(내장 곡 제목 일치)입니다. 관리자: `GET/POST /api/admin/lyrics`, `GET/PUT/DELETE /api/admin/lyrics/:id`, `PUT/DELETE /api/admin/lyrics/bindings/:videoId`(내장 곡에 영상 연결). 저장할 때마다 "표시할 권리가 있음" 확인이 필수이며 변경은 이력에 남습니다.
- 데이터 저장: `lyrics`(가사 본문·표시 근거·출처), `lyrics_videos`(영상 ↔ 가사 연결).
- 오류 코드: `LYRICS_INVALID_LRC`, `LYRICS_LICENSE_REQUIRED`, `LYRICS_NOT_FOUND`. 관리자가 가사 기능을 끄면 `FEATURE_DISABLED`(403). 오류 기록에만 남는 코드: `LYRICS_PROVIDER_FAILED`, `LYRICS_PROVIDER_BAD_ANSWER`.

### M06 발음 가사 (`@gk/pronunciation`) — F-M06-01~13
- 번역이 아니라 **가사의 소리를 사용자가 읽을 수 있는 문자로 옮겨 적는** 기능입니다. 정확도를 보장한다고 표시하지 않으며, 발음 가사가 보일 때마다 "자동 생성된 참고용" 안내와 변환기별 알려진 한계를 함께 보여 줍니다.
- 나눠 내보내기: `@gk/pronunciation`(브라우저에서도 쓰는 지원 표 `ADAPTERS`·`describePair()`·`convertibleTargets()`·`defaultTargetFor()`와 응답 검사 — 사전 없음), `@gk/pronunciation/engine`(변환기 6종의 규칙 — 사전은 밖에서 넣어 줌), `@gk/pronunciation/server`(Node 전용: 사전 3종을 처음 쓸 때 불러옴).
- 변환기와 지원 수준:

| 변환기 | 방식 | 수준 |
| --- | --- | --- |
| 일본어 → 한글 (`ja-hangul`) | 형태소 분석(kuromoji + IPADIC)으로 한자 읽기 → 가나 → 한글 | 지원 |
| 일본어 → 로마자 (`ja-latin`) | 같은 읽기 → 헵번식 로마자 | 지원 |
| 한국어 → 로마자 (`ko-latin`) | 표준 발음 규칙(연음·비음화·유음화·구개음화·ㅎ 축약) → 국어의 로마자 표기법 | 지원 |
| 한국어 → 가타카나 (`ko-katakana`) | 같은 발음 규칙 → 가타카나 | 제한 지원(가타카나로 구분할 수 없는 소리가 있음) |
| 영어 → 한글 (`en-hangul`) | CMU 발음 사전의 소리 → 외래어 표기법. 사전에 없는 낱말만 철자로 추정(화면에 표시) | 지원 |
| 중국어 → 병음 (`zh-latin`) | pinyin-pro 사전 → 성조 부호가 붙은 병음 | 지원 |

- 지원 수준은 `supported` / `limited` / `unsupported`(변환기 없음 — 원문만 표시) / `same`(이미 그 문자로 쓰인 가사) 네 가지이며 화면에 그대로 표시합니다. 다른 문자로 몰래 바꿔 보여 주지 않습니다(DECISIONS D-033).
- 어떤 문자로 보여 줄지는 **앱 표시 언어**가 정합니다(한국어 앱 → 한글, 일본어 앱 → 가타카나, 그 밖 → 로마자가 기본. 위치는 쓰지 않음). 사용자가 언제든 바꿀 수 있고 선택은 브라우저에 저장됩니다. 운영자는 언어별 기본 문자를 바꿀 수 있습니다.
- 적용 순서: 줄 수정(운영자) → 낱말 수정(운영자) → 변환기. 변환 결과는 `pronunciation_cache`에 저장해 다시 계산하지 않으며, 수정·설정이 바뀌면 해당 캐시를 지웁니다.
- 서버 API: `GET /api/lyrics/:id/pronunciation?target=`(서비스가 가진 가사만 변환 — 방문자가 보낸 글을 변환하는 API는 없음), `POST /api/lyrics/:id/suggestions`(사용자 수정 제안: 익명, 방문자당 분당 6건, 대기 500건까지). 관리자: `GET /api/admin/pronunciation/status`, `GET/PUT /api/admin/pronunciation/overrides`, `DELETE …/overrides/:id`, `GET …/lines`(가사 한 곡의 줄별 현재 표기), `GET …/suggestions`, `POST …/suggestions/:id/review`(반영 / 거절), `POST …/preview`(운영자가 넣은 글을 시험 변환), `POST …/cache/clear`.
- 데이터 저장: `pronunciation_cache`, `pronunciation_overrides`(낱말·줄 수정), `pronunciation_suggestions`(사용자 제안. 결정된 제안은 90일 뒤 삭제).
- 설정: `pronunciation.config { disabledAdapters, defaults, fallback }`(변환기별 끄기, 언어별 기본 문자, 기본 문자 대체값).
- 오류 코드: `PRONUNCIATION_UNAVAILABLE`(사전을 불러오지 못함 — 원문은 계속 표시), `SUGGESTIONS_FULL`, `SUGGESTION_REJECTED`.
- 사전은 서버에서만, 처음 쓸 때 불러옵니다(메모리 사용량은 [DEPLOYMENT.md](./DEPLOYMENT.md) 참고). 브라우저에는 사전을 싣지 않습니다.

### M07 TV·QR 리모컨 / M08 룸 (`@gk/rooms`, `@gk/tv-remote`) — F-M07-01~08, F-M08-01~08
설계 판단의 이유는 DECISIONS D-039~D-050에 있습니다.

- **`@gk/rooms` (룸의 규칙, 순수 함수)**: `createRoomRecord()`, `addMember()`, `applyRoomCommand(record, actor, command, now)` → 새 상태 + 해야 할 일(화면에 전달, 내보내기, 종료 등), `authorize()`(권한 판정), `rightsOf()`(화면이 버튼을 보여 줄지 정할 때 쓰는 같은 판정), `toSnapshot()`(기기에 보내는 모습), 코드·링크 도구(`normalizeRoomCode()`, `formatRoomCode()`, `buildInvitePath()`, `parseInviteFragment()`), 통신 규약(`protocol.ts`). 서버 전용 입력 검증은 `@gk/rooms/server`에 따로 있어 브라우저 묶음에 검증 라이브러리가 실리지 않습니다.
- **데이터**: `RoomRecord { id, rev, members[], queue(@gk/queue의 상태), permissions, display { lyricsMode, lyricsTarget, skin } }`. 참가자 `{ id, no, name, role(host/guest), device(screen/remote), keyHash, joinedAt, lastSeenAt }`. 기기에 보내는 `RoomSnapshot`에는 키가 없고, 초대(코드·링크)는 룸 안의 참가자에게만 들어갑니다.
- **통신 규약** (WebSocket `/ws`, JSON 문자열, 규약 버전 1)
  - 브라우저 → 서버: `hello`(룸·참가자·키) / `cmd`(번호 + 조작) / `report`(화면만: 재생 상태) / `ping`
  - 서버 → 브라우저: `welcome`(나는 누구 + 전체 상태 + 재생 상태) / `state`(받아들인 변경마다 전체 상태) / `playback` / `transport`(화면만: 재생·일시정지·처음부터·이동) / `ack`(조작별 수락·거절) / `bye`(종료 이유) / `pong`
  - 조작 종류: `queue`(예약 명령, M04와 같은 명령) · `transport` · `display` · `rename` · `permissions` · `kick` · `rotateInvite` · `end` · `leave`
  - 종료 이유(닫힘 코드 4000번대): `ended` `kicked` `left` `replaced` `unauthorized` `invalid` `rate` `full` `disabled` `shutdown`
- **`@gk/tv-remote` (브라우저 쪽 연결)**: `createRoomConnection()` — 자동 재접속(0.5초~15초, 흩뜨림), 신호 주고받기, 조작별 응답 대기(10초), 네트워크 꺼짐/켜짐 대응. `estimatePosition()` — 리모컨의 재생 위치 추정. `qrMatrix()` / `qrSvgPath()` — QR코드 생성(외부 서비스에 주소를 보내지 않음).
- **서버** (`apps/server/src/services/rooms.ts`, `http/room-socket.ts`, `routes/rooms.ts`): 룸 만들기·참여는 HTTP, 그 뒤는 `/ws`. 룸 상태는 서버가 기준이고 `rooms` 표에 저장해 재시작 후 복구합니다. 문 앞 검사(출처, 메시지 크기, 속도, 주소별 연결 수)는 소켓 계층이, 권한과 규칙은 룸 서비스가 맡습니다.
- **화면** (`apps/web`)
  - `state/room.ts`: 이 브라우저가 어느 룸의 누구인지(접속 정보 저장·복구), 연결 상태, 현재 룸 상태. `state/session.ts`의 `dispatch`가 룸 안에서는 명령을 서버로 보내고 결과(`confirmed`)를 돌려줍니다 — 검색·예약·재생 화면은 혼자 부를 때와 같은 코드를 씁니다.
  - `features/room/RoomRuntime.tsx`: 룸과 플레이어를 잇는 부분(화면이면 재생 지시를 실행하고 상태를 보고, 리모컨이면 위치를 추정).
  - `features/room/`: 초대 카드(QR·코드), 룸 대화상자(참가자·권한·내보내기·종료), 리모컨 화면. `features/tv/`: TV 모드.
  - 주소: `/{언어}/tv/`(TV 모드), `/{언어}/remote/`(리모컨), `/j/`(초대 링크·코드 입력으로 가는 짧은 주소).
- 오류 코드: `ROOM_NOT_FOUND`, `ROOM_FULL`, `ROOM_LIMIT_REACHED`, `ROOM_TOO_MANY_ATTEMPTS`, `ROOM_UNAUTHORIZED`, `ROOM_FORBIDDEN`, `ROOM_LAST_HOST`, `ROOM_MEMBER_NOT_FOUND`, `ROOM_NO_SCREEN`, `ROOM_INVALID_MESSAGE`, `ROOM_INVALID_NAME`, `ROOM_RATE_LIMITED`. 연결 쪽(`CONNECTION_ERRORS`): `ROOM_OFFLINE`, `ROOM_CONNECTION_LOST`, `ROOM_TIMEOUT`.
- 아직 없는 것: 화면 여러 대의 재생 위치 맞추기, 서버 여러 대 구성.

### M09 휴대폰 마이크 — 실험 기능 (`@gk/microphone`) — F-M09-01~07
- 소리의 길: 휴대폰 마이크 → WebRTC 오디오(기기 간 직접 연결) → 룸의 화면(TV·컴퓨터)의 오디오 재생. 서버는 소리를 받지도 저장하지도 않는다.
- 연결 신호: 룸 연결(WebSocket)에 `signal` 메시지가 추가됐다(`mic-offer`·`mic-answer`·`mic-ice`·`mic-stop`·`mic-stats`). 서버는 내용을 읽지 않고 한 사람에게만 전달하며, 휴대폰↔화면 사이만, 기능이 켜져 있을 때만, 보낸 순서 그대로, 회원당 10초에 120개까지만 전달한다(`canRelaySignal`, `apps/server/src/services/rooms.ts`).
- 로직(`@gk/microphone`, 브라우저 API 없이 테스트 가능): 지원 환경 감지, 휴대폰 쪽 제어(`createMicSender`), 화면 쪽 제어(`createMicReceiver`), 지연 추정·등급(`estimateLatencyMs`, `latencyGrade`), 신호 내용 검사.
- 브라우저 연결부: `apps/web/src/state/microphone.ts`(실제 마이크·RTCPeerConnection·오디오 요소). 화면: 리모컨의 마이크 카드(`features/mic/MicPanel.tsx`), 화면 쪽 목록·음량·끊기(`features/mic/MicIncoming.tsx`).
- 지연: 연결 통계의 왕복 시간/2 + 화면 쪽 버퍼 시간 + 기기 처리 추정 60ms. 100ms 이하 "적음", 250ms 이상 "큼 — 실시간으로 부르기에 적합하지 않음".
- 소리 효과(D-249): 휴대폰에서 만든다(`apps/web/src/lib/voice-audio.ts`, 음 높이 계산은 `public/audio/voice.js`). 연결마다 소리 길이 두 개다: 첫째는 목소리, 둘째는 에코만. 에코와 목소리 바꾸기를 모두 끄면 전과 똑같이 마이크를 그대로 보낸다. 설정은 `UserPrefs.mic`에 이 브라우저에만 저장한다.
- 설정 `microphone.config`: STUN 서버 주소(기본 없음), 화면당 동시 마이크 수(기본 2). TURN(중계) 서버는 없다(X-M09-01).

### M10 차량 모드 (`@gk/car-mode`) — F-M10-01~04
- `/{언어}/car/` 화면(`apps/web/src/features/car`). 로직: 안전 안내 확인 상태, 한계 고지 목록, 화면 켜짐 유지(`createWakeLock`).
- 큰 버튼(64px 이상)으로 검색·바로 재생·예약·재생 제어·현재 곡·대기 목록. 블루투스를 제어한다고 표시하지 않는다.

### M11 스킨 (`@gk/themes`, `@gk/ui`) — F-M11-01~06
- 공개 인터페이스: `SKINS`, `resolveSkins()`, `skinsToCss()`, `validateSkin()`(대비 검사), Tailwind 프리셋.
- 스킨: Premium Dark(기본), Neon Club, Minimal Light, Luxury Gold. 선택은 브라우저에 저장하고 첫 화면부터 적용합니다(깜빡임 없음).

### M12 댄스 코치 / M13 캐릭터 (`@gk/dance-coach`, `@gk/dance-characters`) — F-M12-01~13, F-M13-01~05
- `@gk/dance-board`(관리자 화면·서버 공용): 곡이 어느 단계에 있는지와 현황판의 계산. 관리자 전체 맵과 `/api/status/factory`(D-195)가 같이 쓴다
- `@gk/dance-coach`(브라우저·서버 공용, 외부 라이브러리 없음)
  - 뼈대와 자세: `rig.ts`(관절 값 25개, `solvePose()`로 관절 위치 계산, `mirrorRig()`), `motion.ts`(동작 = 박자별 자세 목록)
  - 동작과 순서: `moves.ts`(직접 만든 동작), `routines.ts`(난이도별 연습 순서 — 속도가 아니라 **동작이 다름**), `timeline.ts`(지금 박자의 동작·자세, 복잡도 계산)
  - 운영자 안무: `choreography.ts`(`parseChoreography()` — 서버와 관리자 화면이 같은 검사를 씀), `info.ts`(서버 응답)
  - 박자와 연습: `clock.ts`(템포, 탭 템포, 재생 위치 추정), `practice.ts`(지원 상태, 구간 반복, 진행 상태)
  - 카메라 점수: `scoring.ts`(`PoseScorer` — 팔 동작 유사도·몸 방향·타이밍)
- `@gk/dance-characters`: `definitions.ts`(외형 데이터 5종, 운영자 목록), `figure.ts`(외형 + 관절 위치 → 도형 목록), `render3d.ts`(Three.js)·`render2d.ts`(캔버스)가 같은 도형 목록을 그림, `stage.ts`(3D → 2D → 기본 댄서 순서의 대체).
- 외형(캐릭터)과 동작 데이터는 분리되어 있고, 모든 캐릭터가 같은 뼈대와 동작 인터페이스를 씁니다.
- 화면(`apps/web/src/features/dance`): `use-dance-session.ts`가 공식 플레이어의 위치를 읽어 박자를 계산하고(`seekTo`, `setPlaybackRate`만 사용), `DancePanel`이 캐릭터·동작 설명·조작을 보여 줍니다. 캐릭터는 영상 옆 영역에 그리며 플레이어를 덮지 않습니다.
- 서버: `GET /api/dance?videoId=`(지원 상태와 등록 안무), `GET /api/dance/video?videoId=`(노래의 안무 영상 후보, D-095; 표 `dance_video_links`에 28일 사용, 29일에 삭제), 관리자 API `/api/admin/dance/*`(안무 등록·수정·삭제·검사, 영상별 끄기), 설정 `dance.config`.

### M15 광고·홍보 (`@gk/advertising`)
- 의존성 없는 순수 로직: 영역 목록(`home`·`search`·`queue`), 설정 정리(`sanitizeAdsConfig`), 안전한 링크 검사, 영역에 보여 줄 항목 고르기(`slotItems`, `pickSlotItem`), 외부 제공자 판정(`resolveAdProvider`). 등록된 외부 제공자는 없다(`AD_PROVIDERS = []`).
- 설정 `ads.config`(엄격한 검사는 `packages/settings/src/schemas/ads.ts`)가 공개 설정(`/api/config`)의 `ads`로 내려간다.
- 화면: `apps/web/src/components/AdSlot.tsx` 한 컴포넌트가 검색 패널과 예약 목록 안의 흐름 속 칸으로 들어간다. 플레이어·가사·TV 화면에는 없다.
- 관리자: "광고·홍보" 섹션(`apps/admin/src/sections/Ads.tsx`).
- 카메라 분석(§16): `CameraCoach`가 동의 창 뒤에만 카메라를 요청하고, `pose-engine.ts`가 이 앱이 제공하는 `/pose/` 파일(빌드 때 설치된 패키지에서 복사)을 불러 기기 안에서 분석합니다. 영상·좌표는 서버로 가지 않습니다. 결과는 참고용입니다.
- 실제 곡의 안무는 권리 확보가 필요하므로 포함하지 않으며, 그런 곡은 "기본 연습 동작만 지원"으로 표시합니다.

### M14 관리자 (`apps/admin`, `@gk/settings`) — F-M14-01~11
- 인증: 비밀번호는 환경변수(`ADMIN_PASSWORD` 12자 이상 또는 `ADMIN_PASSWORD_HASH`). 기본 계정 없음. 로그인 5회 실패 시 15분 잠금.
- 세션: httpOnly·SameSite=Strict 쿠키(`/api/admin` 경로 한정). 변경 요청은 허용된 출처 + 전용 헤더가 있어야 합니다. 12시간 뒤 끝나며, 작업이 도는 창은 비밀번호를 넣은 뒤 7일까지 이어집니다(D-198).
- 화면: 서비스 상태, 기능 켜기·끄기, 노래 검색(제공자 상태·사용량·캐시, 우선순위·제외 규칙, 국가별 키워드, 순위 미리보기), 가사(제공 업체 연결 상태·끄기, 등록·수정·삭제, 영상 연결, 내장 가사 보기·끄기), 발음 가사(변환기 상태·끄기, 언어별 기본 문자, 시험 변환, 낱말·줄 수정, 사용자 제안 검토, 변환 캐시), 룸(열린 룸 수·연결 수·룸별 숫자, 강제 종료, 인원·룸 수·보관 시간·게스트 권한 기본값), 스킨, 검수 결과, 오류 기록, API 사용량, 변경 이력, 전체 설정(JSON 편집·기본값 복원). 댄스 코치(안무·캐릭터), 광고·홍보 화면 포함.

### M16 자동 검수 (`@gk/quality-check`) — F-M16-01~06
- 기능 등록부(`registry.ts`) ↔ 테스트 제목의 기능 번호(`[F-M04-02]`, `[S07]`)로 회귀 범위를 관리합니다.
- `pnpm qa`: 타입 검사 → 코드 규칙 검사 → 단위·통합 테스트 → 운영용 빌드 → 브라우저 테스트(사용자 시나리오 + 화면 검사) → 보고서.
- 판정: 통과 / 실패 / 미실행 / 외부 서비스 설정 필요 / 실기기 검사 필요. 실패 기록에는 오류 메시지·재현 명령·화면 캡처·서버 기록·시각·코드 버전이 남습니다.
- `pnpm qa:gate`: 배포 차단 판정. 핵심·보안 기능이 검증되지 않았거나 실패가 있으면 차단합니다. 보고서가 현재 코드와 다르면(소스 지문 불일치) 역시 차단합니다.

### M17 사용자 설정 (`@gk/user-prefs`) — F-M17-01~05
- 설정, 즐겨찾기, 최근 재생·검색, 영상별 가사 싱크 오프셋을 브라우저에 저장합니다. 저장값이 손상돼도 항목별로 기본값으로 복구합니다.
- 화면: "보관함"(즐겨찾기 / 최근 재생), 검색 첫 화면의 최근 검색어, 설정 창의 "기록 지우기". 관리자가 "즐겨찾기" 기능을 끄면 함께 꺼집니다(DECISIONS D-027).

### M18 오류·성능·보안 — F-M18-01~08
- 브라우저 오류 보고(`POST /api/errors`), 앱 시작 실패 감지, 보안 헤더(CSP 등), API 요청 횟수 제한(화면 파일은 제한하지 않음. 검색 API는 따로 분당 30회 기본, `SEARCH_RATE_LIMIT_PER_MINUTE`로 조정), 첫 화면 용량 기준 검사, 비밀값 저장소 유입 검사.

### M19 배포·버전 — F-M19-01~06
- `GET /api/health`, `GET /api/version`(버전·코드 버전·빌드 시각·소스 지문). 운영 환경에서 필수 설정이 없으면 시작하지 않습니다. DB 구조 변경은 시작할 때 자동 적용합니다.
- 컨테이너: `Dockerfile`(빌드 단계 → 서버 실행에 필요한 것만 담은 실행 단계, 일반 사용자 권한, 상태 점검, `/app/data` 볼륨), `docker-compose.yml`(앱 + PostgreSQL). 저장소의 폴더 구조를 이미지 안에서도 유지해 서버가 화면 파일과 검수 보고서를 같은 상대 경로에서 찾습니다. 소스 지문은 git 없이 계산하므로 이미지 안에서도 같은 값이 나옵니다.
- 자동 검사: `.github/workflows/ci.yml`(푸시마다, 배포 조건) — 빠른 검수(`pnpm qa --quick`) → 배포 차단 검사(`pnpm qa:gate`) → 이미지 빌드·실행 확인. `.github/workflows/full-qa.yml`(매주·수동) — 전체 검수(`pnpm qa`) → `pnpm qa:gate`(D-098, D-150). `tests/unit/deploy-config.test.ts`가 이 파일들이 저장소와 어긋나지 않는지(Node·pnpm 버전, 비밀값 미포함, 지문 대상 파일 누락 없음, DB 비밀번호 기본값 없음) 검사합니다.

## 6. 서버

- 프레임워크: Fastify 5. 진입점 `apps/server/src/index.ts`, 앱 구성 `src/app.ts`.
- 현재 API:

| 주소 | 설명 |
| --- | --- |
| `GET /api/health`, `GET /api/version`, `GET /api/config` | 상태, 버전, 브라우저용 공개 설정(비밀값 없음) |
| `POST /api/errors` | 브라우저 오류 보고 |
| `GET /api/search`, `GET /api/search/home`, `GET /api/videos/:id` | 노래 검색, 첫 화면 추천, 링크로 추가할 영상 확인 |
| `GET /api/lyrics`, `GET /api/lyrics/:id/pronunciation`, `POST /api/lyrics/:id/suggestions` | 영상의 가사, 발음 가사, 발음 수정 제안 |
| `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/session` | 관리자 인증 |
| `GET /api/admin/status` | 서비스 상태 |
| `GET/PUT /api/admin/settings/:key`, `POST …/reset`, `POST /api/admin/settings/reset-all` | 설정 조회·변경·기본값 복원 |
| `GET /api/admin/audit`, `GET/DELETE /api/admin/errors`, `GET /api/admin/usage`, `GET /api/admin/qa` | 변경 이력, 오류 기록, API 사용량, 검수 결과 |
| `GET /api/admin/search/status`, `GET /api/admin/search/preview`, `POST /api/admin/search/cache/clear` | 검색 제공자 상태·사용량, 순위 미리보기, 검색 캐시 비우기 |
| `POST /api/rooms`, `POST /api/rooms/join` | 룸 만들기, 참여(코드·QR 링크·호스트 링크 — 모두 요청 본문으로) |
| `GET /ws` (WebSocket) | 룸 실시간 통신 |
| `GET /api/admin/rooms`, `POST /api/admin/rooms/:id/end` | 운영자용 룸 목록(숫자만)과 강제 종료 |
| `/api/admin/lyrics…`, `/api/admin/pronunciation/…` | 가사 등록·영상 연결, 발음 변환기 상태·수정·제안 검토·시험 변환 (5장 M05·M06 참고) |

- DB 테이블(현재): `settings`, `audit_log`, `admin_sessions`, `error_log`, `api_usage`, `search_cache`, `lyrics`, `lyrics_videos`, `pronunciation_cache`, `pronunciation_overrides`, `pronunciation_suggestions`, `rooms`(룸 상태 JSON, 초대 코드·참여 토큰, 호스트 토큰의 해시, 기한), `schema_migrations`.
- DB는 `Db` 인터페이스 뒤에 있고 PostgreSQL(`pg`)과 내장 DB(PGlite) 두 구현이 있습니다. `DATABASE_URL`이 없으면 내장 DB를 씁니다(서버 1대 전용).

## 7. 사용자 화면 (apps/web)

- 주소: `/{언어}/`(노래방 화면), `/{언어}/tv/`(TV 모드), `/{언어}/remote/`(휴대폰 리모컨), `/j/`(QR·코드 접속용 짧은 주소). `/{언어}/car/`(차량 모드)는 6단계에서 추가됩니다.
- 한 화면(Stage) 안에서 영역을 전환합니다. 페이지를 옮기지 않으므로 검색하거나 예약 목록을 보는 동안에도 플레이어가 끊기지 않습니다.

| 화면 폭 | 배치 |
| --- | --- |
| 휴대폰 (768px 미만) | 영상을 위에 고정 + 아래 탭(검색 / 예약 목록 / 가사 / 보관함)으로 한 영역씩 표시. 노래하는 중에 가사 탭을 열면 머리글을 숨겨 가사 줄 수를 늘림 |
| 태블릿 (768px 이상) | 2열: 왼쪽에 플레이어와 예약 목록, 오른쪽에 검색 / 보관함 / 가사 (보기 전환) |
| PC·TV (1280px 이상) | 3열: 검색·보관함 / 플레이어와 그 아래 가사 / 예약 목록 |

- 화면 크기 조건(휴대폰·태블릿·넓은 화면·TV·차량)은 `shell/layout-media.json` 한 곳에 있습니다. CSS는 `@media (--gk-phone)`처럼 이름으로 쓰고(빌드 때 `postcss-layout-media.cjs`가 풀어 씀), 코드는 `shell/layout.ts`의 `matchesLayout()`으로 묻습니다. 하단 탭·영상·상태 줄·영상 아래 안내의 높이는 같은 파일의 `usePublishedHeight`가 `<html>`에 올립니다.
- 여러 기능이 함께 쓰는 화면 조각은 `components/`(노래 카드, 홍보 칸), 도우미는 `lib/`에 둡니다. 기능 폴더끼리는 서로 불러오지 않고, 기능을 모아 만든 화면(stage·tv·car·room)만 예외입니다.
- 화면 구성 파일: `features/stage`(배치와 하단 탭), `features/search`(검색창, 결과, 추천, 링크로 추가), `features/player`(플레이어, 현재 곡, 오류·자동 재생 차단·끝남 안내), `features/queue`(예약 목록), `features/library`(즐겨찾기, 최근 재생), `features/lyrics`(가사 패널, 가사 줄, 가사 설정 창, 발음 수정 제안 창).
- 가사는 영상 위에 겹쳐 그리지 않습니다(YouTube 플레이어를 가리지 않음). 보기 방식은 원문 / 발음 / 둘 다 / 숨김이며, 글자 크기·줄 간격·배경 투명도·강조 색·발음 글자 크기·싱크 보정을 바꿀 수 있습니다. 가사 줄 부품(`LyricsLines`)은 4단계 TV 화면에서 다시 씁니다.
- 상태(zustand): `usePrefs`(사용자 설정), `useConfig`(서버 공개 설정 — 실패하면 저장된 값·기본값으로 동작), `useSession`(예약 목록과 현재 곡, 브라우저에 저장), `useSearch`(검색 요청과 결과, 늦게 도착한 이전 검색 결과는 버림), `usePlayer`(플레이어 상태), `useLyrics`(지금 곡의 가사와 발음 가사, 영상별 싱크 보정 — 곡이 바뀐 뒤 늦게 도착한 답은 버림), `useLibrary`(즐겨찾기·최근 기록), `useUi`(보고 있는 탭).
- 흐름: 검색 → "지금 재생" 또는 "예약" → 재생 → 끝나면 다음 예약곡 자동 재생 → 예약이 없으면 "모든 노래가 끝났습니다" 화면과 검색 안내. 자동 재생이 막히면 큰 재생 버튼을 보여줍니다.
- TV 모드(`features/tv`)는 전용 배치입니다: 왼쪽에 영상·현재 곡·가사, 오른쪽에 초대(QR·코드)와 다음 곡 목록. 글자와 간격이 화면 폭에 비례해 커지고, 방향키로 모든 조작에 닿습니다. 리모컨(`features/room/RemoteScreen.tsx`)은 위 Stage 화면을 그대로 쓰되 영상 자리에 "지금 재생 중인 곡 + 조작 버튼"을 둡니다.
- 룸 안에서는 예약 목록과 화면 설정의 기준이 서버입니다(`useRoom`). `useSession`은 같은 모양으로 그 상태를 보여 주므로 검색·예약·가사 화면 코드는 혼자 부를 때와 같습니다.
- 앱 코드가 뜨기 전에 실행되는 짧은 시작 스크립트가 저장된 스킨을 적용하고, 초기 오류와 시작 실패(15초)를 감지해 사용자에게 알리고 서버에 보고합니다.

## 8. 테스트 구조

| 종류 | 도구 | 대상 |
| --- | --- | --- |
| 단위 | Vitest (`packages/*/src/*.test.ts`, `tests/unit`) | 모듈의 순수 로직 |
| 통합 | Vitest (`tests/integration`) | 서버 + DB (내장 DB 또는 `TEST_DATABASE_URL`의 PostgreSQL) |
| 사용자 시나리오 | Playwright (`tests/e2e`) | **운영용 빌드**를 실제 브라우저로 조작 |
| 화면 검사 | Playwright (`tests/visual`) | 휴대폰·태블릿·PC·TV 크기 × 언어 × 스킨: 가로 스크롤, 잘림, 가려짐, 글자 대비, 터치 영역, 화면 캡처 |

룸 테스트는 기기마다 브라우저 컨텍스트를 따로 열어(TV 1대 + 휴대폰 여러 대) 실제 서버에 붙이고, 휴대폰은 화면의 QR코드를 찍어 해독하거나 코드를 입력해 들어옵니다(`tests/support/room-pages.ts`).

외부 서비스는 테스트에서 대역으로 바꿉니다: 검색은 `fixture` 제공자, YouTube 플레이어 스크립트는 가짜 플레이어.
그래서 **실제 YouTube 검색·재생은 자동 테스트로 확인되지 않으며**, "외부 서비스 설정 필요"·"실기기 검사 필요" 항목으로 따로 추적합니다.
