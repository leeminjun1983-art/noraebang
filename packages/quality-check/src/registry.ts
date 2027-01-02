import type { ModuleId } from '@gk/shared-types';
import type { DeviceCheckInfo, ExternalCheckInfo, FeatureInfo, ModuleInfo, ScenarioInfo } from './types';

/**
 * Feature registry — the single source of truth that links the work order's requirements to
 * automated tests (regression mapping, §19.5). A test covers a feature by carrying its id in the
 * test title, e.g. `it('… [F-M04-02]')`. A feature without a passing test is reported as
 * "미실행" (not run) and can never be shown as complete (§1 rule 5).
 */

export const MODULES: readonly ModuleInfo[] = [
  { id: 'M01', title: { ko: '국가·언어 자동 감지', en: 'Country & language detection' }, spec: '§3', stage: 1 },
  { id: 'M02', title: { ko: '글로벌 노래 검색', en: 'Global song search' }, spec: '§4', stage: 2 },
  { id: 'M03', title: { ko: 'YouTube 영상 재생', en: 'YouTube playback' }, spec: '§5', stage: 2 },
  { id: 'M04', title: { ko: '예약 대기열', en: 'Reservation queue' }, spec: '§6', stage: 2 },
  { id: 'M05', title: { ko: '원어 가사·싱크', en: 'Lyrics & sync' }, spec: '§7', stage: 3 },
  { id: 'M06', title: { ko: '국가별 발음 가사', en: 'Pronunciation lyrics' }, spec: '§8', stage: 3 },
  { id: 'M07', title: { ko: 'TV 연결·QR 리모컨', en: 'TV link & QR remote' }, spec: '§9', stage: 4 },
  { id: 'M08', title: { ko: '다중 사용자 룸', en: 'Multi-user rooms' }, spec: '§10', stage: 4 },
  { id: 'M09', title: { ko: '휴대폰 무선 마이크 (실험)', en: 'Phone wireless microphone (experimental)' }, spec: '§11', stage: 6 },
  { id: 'M10', title: { ko: '차량 블루투스 모드', en: 'Car mode' }, spec: '§12', stage: 6 },
  { id: 'M11', title: { ko: '디자인 스킨', en: 'Design skins' }, spec: '§13', stage: 1 },
  { id: 'M12', title: { ko: '댄스 코치', en: 'Dance Coach' }, spec: '§14, §16', stage: 5 },
  { id: 'M13', title: { ko: '댄스 캐릭터', en: 'Dance characters' }, spec: '§15', stage: 5 },
  { id: 'M14', title: { ko: '관리자 대시보드', en: 'Admin dashboard' }, spec: '§17', stage: 1 },
  { id: 'M15', title: { ko: '광고·수익화', en: 'Advertising' }, spec: '§18', stage: 6 },
  { id: 'M16', title: { ko: '자동 검수·테스트', en: 'Automated QA' }, spec: '§19', stage: 7 },
  { id: 'M17', title: { ko: '사용자 설정·즐겨찾기·최근 기록', en: 'User settings, favorites, history' }, spec: '§3, §15', stage: 1 },
  { id: 'M18', title: { ko: '오류 로그·성능·보안', en: 'Error log, performance, security' }, spec: '§17, §20', stage: 1 },
  { id: 'M19', title: { ko: '배포·업데이트·버전', en: 'Deployment & versioning' }, spec: '§19.8, §23', stage: 7 },
];

/**
 * Features whose behaviour is server-side, data or policy only. Every other feature is something
 * the user sees or does and therefore needs a passing browser test before it counts as verified.
 */
const LOGIC_ONLY = new Set([
  'F-M01-04',
  'F-M02-03', 'F-M02-04', 'F-M02-10', 'F-M02-12', 'F-M02-25', 'F-M02-27',
  'F-M03-07',
  'F-M04-05', 'F-M04-08',
  'F-M05-06',
  'F-M06-01', 'F-M06-02', 'F-M06-03', 'F-M06-04', 'F-M06-05', 'F-M06-06', 'F-M06-09', 'F-M06-10',
  'F-M07-06',
  'F-M08-03', 'F-M08-06', 'F-M08-07', 'F-M08-08',
  'F-M09-05',
  'F-M12-02', 'F-M12-11',
  'F-M13-02',
  'F-M14-02', 'F-M14-04', 'F-M14-05',
  'F-M15-04',
  'F-M16-01', 'F-M16-02', 'F-M16-03', 'F-M16-04', 'F-M16-05',
  'F-M18-04', 'F-M18-05', 'F-M18-06', 'F-M18-07', 'F-M18-08',
  'F-M19-01', 'F-M19-04', 'F-M19-05', 'F-M19-06',
]);

type Flag = 'critical' | 'security';

function f(id: string, spec: string, ko: string, en: string, ...flags: Flag[]): FeatureInfo {
  const module = /^F-(M\d\d)-\d{2,3}$/.exec(id)?.[1] as ModuleId | undefined;
  if (!module) throw new Error(`Bad feature id: ${id}`);
  return { id, module, spec, title: { ko, en }, critical: flags.includes('critical'), security: flags.includes('security'), evidence: LOGIC_ONLY.has(id) ? 'any' : 'browser' };
}

export const FEATURES: readonly FeatureInfo[] = [
  // ---- M01 국가·언어 ---------------------------------------------------------------------
  f('F-M01-01', '§3.1', '브라우저 언어로 화면 언어를 자동 선택한다 (미지원 언어는 영어)', 'The UI language follows the browser language (English when unsupported)', 'critical'),
  f('F-M01-02', '§3.1', '국가 추정은 검색 우선순위의 보조 신호로만 쓰고, 사용자가 검색 국가를 바꿀 수 있다', 'The country estimate only prioritises search; the user can change the search country'),
  f('F-M01-03', '§3.1', '사용자가 언어를 직접 바꿀 수 있고 선택이 유지된다', 'The user can change the language and the choice is remembered'),
  f('F-M01-04', '§2', '제공하는 모든 언어의 번역이 빠짐없이 존재한다', 'Every offered language has a complete translation'),
  f('F-M01-05', '§2', '오른쪽에서 왼쪽으로 쓰는 언어의 화면 방향을 지원한다', 'Right-to-left languages are laid out correctly'),
  f('F-M01-06', '§3.1', '휴대폰은 검색과 분리된 홈 화면(이어 부르기·바로가기·인기곡·최근 재생, 검색창·키보드 없음)에서 시작하고 검색은 따로 들어간다. 휴대폰 뒤로 버튼은 열린 창을 닫거나 이전 화면으로 돌아가며 첫 화면에서만 앱을 나간다. 앱 안 로고는 설치 아이콘과 같은 그림이고 누르면 홈으로 간다', "Phones start on a home screen of their own (continue, shortcuts, popular, recently sung; no search box, no keyboard) and search is entered separately; the phone's Back closes an open dialog or returns to the screen before and leaves the app only from the first screen; the logo is the installed icon's picture and goes home"),
  f('F-M01-07', '§3.1', '휴대폰에서 재생 버튼(처음부터·재생/일시정지·다음 곡) 아래에 짧은 이름표를 보여주고, 상단에는 언어·설정만 두며 스킨은 설정에서 고른다', 'On phones the playback buttons (restart, play / pause, next) carry a short word under them; the header has language and settings, and the skin is chosen in the settings'),
  f('F-M01-08', '§3.1', '앱을 새로 열면 2~3초 인트로(아이콘·이름·노래·댄스·같이)를 보여주고 홈으로 넘어간다. 누르면 건너뛰고, 움직임 줄이기에서는 정지 화면이며, 새로고침·언어 변경·TV·차량 화면에서는 보이지 않는다', 'A fresh launch shows a 2–3 second intro (icon, name, singing, dancing, together) and then home; a tap skips it, reduced motion shows it still, and a reload, a language change and the TV and car screens never show it'),

  // ---- M02 검색 --------------------------------------------------------------------------
  f('F-M02-01', '§4.1, §4.5', '제목·가수·조합으로 검색하고 결과에 썸네일·제목·채널·길이·재생·예약 버튼을 보여준다', 'Search by title / artist / both; results show thumbnail, title, channel, length, play and reserve', 'critical'),
  f('F-M02-02', '§4.1', '어떤 언어로 검색해도 다른 나라 노래를 찾을 수 있다 (한국어 검색을 한국 노래로 제한하지 않음)', 'Songs from any country can be found whatever the query language'),
  f('F-M02-03', '§4.1', '오타·띄어쓰기 차이를 허용한다', 'Typos and spacing differences are tolerated'),
  f('F-M02-04', '§4.3', '국가별 검색 키워드 프로필을 적용한다', 'Per-country search keyword profiles are applied'),
  f('F-M02-05', '§4.4', '결과 우선순위: 노래방 반주 > 신뢰 채널 > 가사 영상 > 공식 MV > 기타', 'Ranking: noraebang backing > trusted source > lyrics video > official MV > other', 'critical'),
  f('F-M02-06', '§4.4', '관리자가 우선순위·제외 규칙과 키워드 프로필을 조정할 수 있다', 'The operator can adjust ranking / exclusion rules and keyword profiles'),
  f('F-M02-07', '§1, §4.2', '검색 제공자 미설정·할당량 초과·오류를 사실대로 안내하고 대안을 제시한다', 'Missing provider, exceeded quota and errors are reported truthfully with an alternative'),
  f('F-M02-08', '§4.2', 'YouTube 링크나 영상 ID로 곡을 직접 추가할 수 있다', 'A song can be added by YouTube link or video id', 'critical'),
  f('F-M02-09', '§3.1', '첫 화면에 추천·빠른 검색 영역을 제공한다', 'The start screen offers recommendations and quick searches'),
  f('F-M02-10', '§4.2, §17', '검색 결과를 캐시하고 API 사용량을 기록한다', 'Search results are cached and API usage is recorded'),
  f('F-M02-11', '§4.3', '브랜드명은 검색 키워드일 뿐 제휴 DB가 아님을 알린다', 'Brand names are disclosed as search keywords only, not partner databases'),
  f('F-M02-12', '§4.2', '검색 API는 입력을 검증하고 요청 횟수를 제한한다', 'The search API validates input and is rate limited', 'security'),
  f('F-M02-13', '§4.1', '검색어를 몇 글자만 입력해도 추천 검색어를 보여준다 (초성 검색 포함, 글자마다 YouTube에 묻지 않음)', 'Typing a few letters shows suggested searches (Hangul initials included; YouTube is not asked per keystroke)'),
  f('F-M02-14', '§4.2, §5.1', '실제 재생 결과를 기록해 재생되는 영상·채널을 위로, 실제로 거부된 영상은 "이 사이트에서 재생 불가"로 맨 아래에, 채널로만 추정되는 영상은 "막혔을 수 있음"으로 그 위에 재생 버튼과 함께 둔다', 'Real playback results are recorded: videos and channels that play move up, a video that was itself refused is marked "cannot be played on this site" and listed last, a video only guessed from its channel is marked "may not play" above those and can still be tried'),
  f('F-M02-15', '§4.5', '검색·가사를 불러오지 못한 원인(서버에 연결할 수 없음 등)을 구분해 알려준다', 'The cause of a failed search or lyrics request (e.g. the server cannot be reached) is told apart and shown'),
  f('F-M02-16', '§4, §17', 'YouTube API를 쓸 수 없을 때(키 없음·할당량 소진·장애) 검수 엔진 목록에서 제목이 맞는 영상으로 검색에 답하고 일부 결과임을 알린다. 30일 동안 새로 확인하지 못한 제목 등 API 자료는 지우고, 검수 결과는 남긴다', 'While the YouTube API cannot be asked (no key, quota used up, failure) a search is answered from the review engine\'s lists by title and marked as partial. Titles and other API data not refreshed for 30 days are deleted; review results stay'),
  f('F-M02-17', '§4.3, §4.5', '같은 채널의 같은 곡 여러 버전(일반·멜로디 제거·코러스·남자 키·여자 키)을 검색 카드 하나로 묶고, 일반 반주를 먼저 보여 주며 카드에서 버전을 고를 수 있다. 이 나라에서 재생이 거부된 버전은 고를 수 없다', 'Versions of one song from one channel (standard, no melody, chorus, male key, female key) share one search card that shows the standard version first and lets the user choose another; a version refused in this country cannot be chosen'),
  f('F-M02-18', '§4.3, §15', '사용자가 설정에서 먼저 보여 줄 버전(일반·멜로디 제거·코러스·남자 키·여자 키)을 고르면, 그 버전이 있고 재생이 거부되지 않은 곡은 카드에 그 버전이 먼저 보이고 버전 칩도 맨 앞에 온다. 설정은 이 기기에만 저장된다', 'A user can choose in the settings which version (standard, no melody, chorus, male key, female key) is shown first; songs that have it, not refused here, show it on the card and its chip comes first. The choice is kept on this device only'),
  f('F-M02-19', '§4.3, §4.5', '검수 엔진에 등록된 채널의 영상 중 검색어와 맞는 것은 YouTube 사용량을 더 쓰지 않고 모든 검색 결과에 함께 넣어 같은 규칙으로 순위를 매긴다(가수 이름만 검색해도 그 가수의 노래방 곡이 나온다)', 'Videos of the reviewed channels that match the query join every search without extra quota and are ranked by the same rules, so a search for a singer alone lists their karaoke songs'),
  f('F-M02-20', '§4.3, §4.5', '가수 이름을 그 나라 글자로 검색해도("크러쉬") 다른 글자로 적힌 제목("Crush")의 검수된 노래방 곡이 함께 나온다. 이름 짝은 서로 다른 영상 두 개 이상의 제목에서 자동으로 읽는다', 'A search for a singer in one script ("크러쉬") also lists reviewed karaoke songs whose title writes the singer in another ("Crush"); the name pairs are read automatically from the titles of at least two different videos'),
  f('F-M02-21', '§3.1, §4.3', '나라의 노래방 인기차트(한국: TJ 공개 순위)를 서버가 1시간마다 스스로 다시 읽어 홈과 검색 첫 화면에 순위대로 보여 주고, 곡마다 여기서 재생되는 노래방 영상을 연결한다. 읽지 못하면 마지막 순위를 보여 준다', 'The server reads the noraebang chart of a country (Korea: the ranking TJ publishes) again every hour; home and the search start list it by rank, each song linked to a noraebang video that plays here. When it cannot be read the last one stays'),
  f('F-M02-23', '§3.1, §4.3', '나라마다 그 나라의 인기 음악이 첫 화면에 나온다. 서버가 3시간마다 스스로 읽어 두며, 검색 한도를 다 쓴 날에도, 읽지 못한 때에도 마지막 목록이 남는다. 검색과 조회의 하루 한도는 따로 센다 (D-202)', "Every country's start screen lists the popular music of that country. The server reads it ahead every three hours; the last list stays on a day whose searches are used up and while it cannot be read. The day's searches and look-ups are counted apart (D-202)", 'critical'),
  f('F-M02-24', '§3.1, §4.3', '첫 화면의 나라별 인기 음악에는 노래만 나온다. 공연 실황, 메들리·모음, 리믹스, 7분이 넘거나 1분이 안 되는 영상은 빼고, 노래가 다섯 곡보다 적을 때만 채워 넣는다 (D-204)', "The popular music of a country on the start screen lists songs only: no concerts, medleys, remixes, nor videos over seven minutes or under one. They fill the list only when it has fewer than five songs (D-204)"),
  f('F-M02-25', '§4.4', '하루 검색의 3분의 1은 손님 몫이다. 서버가 스스로 하는 일과 노트북 작업은 어떤 것이든 그 몫을 쓰지 못한다. 하루가 끝나기 전 2시간에는 손님이 쓰지 않은 몫을 9분의 1만 남기고 자동 작업이 쓴다 (D-210)', 'A third of the day\'s searches is the visitors\'. Nothing the site does by itself, the program on the laptop included, can take it. In the last two hours of the day automatic work may use what visitors left, but for a ninth (D-210)', 'critical'),
  f('F-M02-26', '§4.4', '손님 검색에서 멜로디를 뺀 영상, 코러스 영상, 키를 바꾼 영상은 같은 노래의 일반 반주 뒤에 나오고, 노래방에서 사람이 부른 영상은 노래들 뒤에 나온다. 검색어에 그 말을 넣으면 뒤로 보내지 않는다 (D-207)', 'In a visitor\'s search tracks without the melody, with chorus or in another key come after the ordinary track of the song, and videos of people singing in a noraebang after the songs. Not so when the search asks for them (D-207)'),
  f('F-M02-27', '§3.1, §4.3', '곡의 노래방 영상과 안무는 알고 있는 노래방 회사·1인 안무 채널의 전체 영상 이름에서 먼저 찾고, 검색은 거기 없는 곡에만 쓴다. 같은 곡인지는 한 규칙이 정하고, 실제 182곡의 정답표로 시험한다 (D-233)', "A song's karaoke video and dances are looked for first in the names of all videos of the known karaoke makers and dancers; a search is only for what is not there. One rule says whether a video is of the song, tested with an answer sheet of 182 real songs (D-233)", 'critical'),
  f('F-M02-29', '§3.1, §4.3', '노래방 책처럼 찾는다. 가수를 검색하면 그 가수의 노래 목록이, 노래를 검색하면 같은 제목의 노래가 가수와 함께 나온다(한글·영어 이름, 띄어쓰기, 초성 포함). 곡을 누르면 여기서 재생되는 노래방 영상이 나오고 +만 예약한다. 목록은 노래방 회사 채널의 영상 이름으로 만들고 새로 올라온 노래가 그날 저절로 들어오며, 유튜브 검색 한도를 쓰지 않는다. 목록에 없으면 유튜브에서 찾는다 (D-251)', "Looked up like a noraebang book: a singer's name lists their songs, a song's name the songs so called with their singers (Korean or Latin spelling, spacing and initial consonants included). Tapping a song shows the karaoke videos of it that play here; only + reserves. The book is made of the names of the karaoke makers' videos, new ones join it the same day, and it takes none of the day's searches. What it does not have is searched for on YouTube (D-251)", 'critical'),
  f('F-M02-28', '§3.1, §4.5', '휴대폰에서 곡 목록의 제목이나 줄을 눌러도 글자가 선택되지 않아 크롬의 검색 창이 뜨지 않고, 예약도 되지 않는다. 예약은 예약(+) 버튼으로만 한다. 입력한 글, 가사, 방 번호와 주소는 선택할 수 있다 (D-249)', 'On a phone a tap on the title or row of a listed song selects no word, so Chrome does not open its search sheet, and reserves nothing: only the reserve (+) button does. Typed text, lyrics and the code and address of a room stay selectable (D-249)'),
  f('F-M02-22', '§4.3', '노래방 채널의 홍보·이벤트·공지·챌린지 영상은 노래로 치지 않는다: 검수함, 손님 검색, 댄스 작업 목록에 나오지 않고, 이미 댄스 작업 목록에 들어온 것은 저절로 빠진다. 곡 번호가 있는 영상은 언제나 노래다', 'Announcements, contests and prize draws of karaoke channels are not songs: they are neither reviewed nor offered to visitors nor worked on for a dance, and those on the dance list already leave it by themselves. A video with a catalogue number is always a song', 'critical'),

  // ---- M03 재생 --------------------------------------------------------------------------
  f('F-M03-01', '§5.1', 'YouTube 공식 플레이어로 재생·일시정지한다', 'Play and pause with the official YouTube player', 'critical'),
  f('F-M03-02', '§5.1', '재생 종료를 감지해 다음 예약곡을 자동으로 재생한다', 'The end of a video is detected and the next reserved song starts', 'critical'),
  f('F-M03-03', '§5.1', '삭제·비공개·임베드 금지·지역 제한 영상을 감지해 안내한다. 삭제·비공개 영상은 다음 곡으로 넘어가고, 임베드 금지·지역 제한 영상은 YouTube에서 열거나 건너뛸 수 있다', 'Removed / private / embed-blocked / region-restricted videos are detected and explained; removed or private ones are skipped, embed-blocked or region-restricted ones can be opened on YouTube or skipped', 'critical'),
  f('F-M03-04', '§3.2', '자동 재생이 막히면 명확한 재생 버튼을 보여준다', 'When autoplay is blocked a clear play button is shown'),
  f('F-M03-05', '§5.1, §5.2', '플레이어가 화면 크기에 맞게 조정되고 필수 요소를 가리지 않는다', 'The player is responsive and nothing covers its required elements'),
  f('F-M03-06', '§5.1', '플레이어를 불러오지 못하면 안내하고 다시 시도할 수 있다', 'A player loading failure is explained and can be retried'),
  f('F-M03-07', '§5.2', '영상·음원 추출, 다운로드, 광고 차단, 지역 제한 우회를 하지 않는다', 'No extraction, download, ad blocking or region bypass', 'security'),
  f('F-M03-09', '§5.1', 'YouTube에서만 재생되는 영상은 YouTube에서 열어 부르고, 영상 길이로 끝을 추정해 화면으로 돌아오면 예약한 다음 곡을 이어서 재생한다 (제한을 우회하지 않음)', 'A video that only plays on YouTube is opened and sung there; the end is estimated from its length and the next reserved song plays once this page is on screen again (no restriction is worked around)'),
  f('F-M03-08', '§5.1', '재생이 막힌 영상이면 재생 가능한 다른 영상을 바로 보여주고 한 번에 바꿀 수 있다', 'When a video is refused, other playable videos are offered at once and can be switched to with one tap'),
  f('F-M03-10', '§5.1, §17', '운영자가 한 채널의 조회수 높은 영상을 자기 기기의 공식 플레이어로 한 곡씩 잠깐 틀어 보고 재생됨·거부됨(플레이어 코드)·판정 불가를 표로 확인할 수 있다 (플레이어를 가리거나 내려받지 않음)', 'The operator can play a channel\'s most viewed videos one by one for a moment in the official player on their own device and see played / refused (player code) / no verdict in a table (nothing of the player is hidden, nothing is downloaded)'),

  // ---- M04 예약 --------------------------------------------------------------------------
  f('F-M04-01', '§6', '예약 추가·취소', 'Add and cancel reservations', 'critical'),
  f('F-M04-02', '§6', '순서 변경과 우선 재생(다음 곡으로 올리기)', 'Reorder and play-next', 'critical'),
  f('F-M04-03', '§6', '전체 삭제', 'Clear all'),
  f('F-M04-04', '§6', '현재 곡과 대기 곡을 구분하고 제목·가수·순서·예약자·길이를 보여준다', 'Now-playing and waiting songs are distinguished with title, artist, order, reserver and length'),
  f('F-M04-05', '§6', '중복 예약 정책을 룸 설정에 따라 적용한다', 'The duplicate policy follows the room setting'),
  f('F-M04-06', '§6', '새로고침 후에도 대기열이 복구된다', 'The queue is restored after a reload', 'critical'),
  f('F-M04-07', '§3.2', '대기열이 비면 종료 화면과 검색 안내를 보여준다', 'An empty queue shows the finished screen and a hint to search'),
  f('F-M04-08', '§6', '여러 사용자가 동시에 예약해도 서버 기준으로 순서가 정해진다', 'With concurrent reservations the server decides the order', 'critical'),
  f('F-M04-10', '§6', '바로 재생으로 밀려난 곡은 사라지지 않고 예약 목록 맨 앞으로 돌아가며 화면에 알린다. 다음 곡으로 넘긴 곡은 알림의 되돌리기로 다시 부를 수 있다', 'A song pushed off the screen by "play now" is not lost: it waits first in the list again and the page says so. A skipped song can be sung again with the undo of its message'),
  f('F-M04-09', '§6', '다음 곡·곡 건너뛰기', 'Skip to the next song', 'critical'),
  f('F-M04-11', '§6', '예약 목록에서 첫 대기 곡에 "다음 곡"을, 방에서는 내가 예약한 곡에 "내 예약"을 표시한다', 'In the queue the first waiting song is marked as next and, in a room, your own reservations are marked as yours'),

  // ---- M05 가사 --------------------------------------------------------------------------
  f('F-M05-01', '§7.1', '가사 패널은 영상과 독립적이며 원문·발음·동시·숨김 모드를 지원한다', 'The lyrics panel is independent of the video with original / pronunciation / both / hidden modes'),
  f('F-M05-02', '§7.1', '글자 크기·줄 간격·배경 투명도·강조 색을 조절할 수 있다', 'Font size, line spacing, background opacity and highlight color are adjustable'),
  f('F-M05-03', '§7.2', '시간 정보가 있으면 현재 줄을 강조한다', 'With timing data the current line is highlighted'),
  f('F-M05-04', '§7.2', '시간 정보가 없으면 일반 가사와 "싱크 미지원" 안내를 보여준다', 'Without timing data plain lyrics and a "sync not supported" notice are shown'),
  f('F-M05-05', '§7.2', '영상별 싱크 오프셋을 조정하고 저장한다', 'A per-video sync offset can be adjusted and is saved'),
  f('F-M05-06', '§7.3', '사용 권한이 확인된 가사만 표시한다', 'Only rights-cleared lyrics are shown', 'security'),
  f('F-M05-07', '§7.3', '가사가 없어도 재생과 예약은 정상 동작한다', 'Playback and reservations work without lyrics', 'critical'),
  f('F-M05-08', '§7.2, §17', '관리자가 LRC 형식 가사를 등록할 수 있다', 'The operator can register lyrics in LRC format'),
  f('F-M05-09', '§7.3', '가사가 영상 안에 들어 있는 반주·가사 영상은 "가사는 영상 안에 표시됩니다"라고 안내한다', 'For backing and lyric videos that carry their lyrics in the picture the panel says "the lyrics are shown in the video"'),

  // ---- M06 발음 --------------------------------------------------------------------------
  f('F-M06-01', '§8.2', '일본어 → 한글 발음', 'Japanese → Hangul pronunciation'),
  f('F-M06-02', '§8.2', '일본어 → 로마자', 'Japanese → romaji'),
  f('F-M06-03', '§8.2', '한국어 → 로마자', 'Korean → romanisation'),
  f('F-M06-04', '§8.2', '한국어 → 가타카나', 'Korean → katakana'),
  f('F-M06-05', '§8.3', '영어 → 한글 (철자 치환이 아닌 발음 사전 기반)', 'English → Hangul (pronunciation dictionary, not letter substitution)'),
  f('F-M06-06', '§8.2', '중국어 → 병음', 'Chinese → pinyin'),
  f('F-M06-07', '§8.3', '언어 쌍별 지원 수준을 표시하고, 미지원 쌍은 원문과 상태를 안내한다', 'Support level is shown per language pair; unsupported pairs show the original with a notice'),
  f('F-M06-08', '§8.4', '발음 켜기·끄기, 표시 문자 변경, 크기 조절, 줄 단위 동기화', 'Pronunciation on/off, target script, size, per-line sync'),
  f('F-M06-09', '§8.5', '변환 결과를 캐시한다', 'Conversion results are cached'),
  f('F-M06-10', '§8.5', '관리자가 수정한 발음을 우선 적용한다', 'Operator corrections take priority'),
  f('F-M06-11', '§8.4', '사용자가 발음 수정을 제안할 수 있다', 'Users can suggest pronunciation corrections'),
  f('F-M06-12', '§8.5', '위치보다 앱 표시 언어를 기준으로 발음 문자를 고른다', 'The target script follows the app language, not the location'),
  f('F-M06-13', '§8.5', '발음 변환 정확도를 보장한다고 표시하지 않는다 (참고용 안내)', 'No accuracy guarantee is claimed (shown as an aid)'),

  // ---- M07 TV·리모컨 ---------------------------------------------------------------------
  f('F-M07-01', '§9.1', 'TV 화면에 QR코드와 접속 코드를 표시한다', 'The TV screen shows a QR code and a connection code', 'critical'),
  f('F-M07-02', '§9.1', '휴대폰 리모컨으로 검색·예약·대기열·재생·일시정지·다음 곡·가사 모드를 조작한다', 'The phone remote controls search, reservations, queue, play / pause, next and lyrics mode', 'critical'),
  f('F-M07-03', '§9.2', '실시간 양방향 통신으로 화면이 즉시 동기화된다', 'Screens stay in sync through real-time two-way messaging', 'critical'),
  f('F-M07-04', '§9.2', '연결이 끊기면 다시 접속해 서버의 현재 상태를 반영한다', 'After a disconnect the client reconnects and applies the server state', 'critical'),
  f('F-M07-05', '§3.1', 'TV 리모컨(방향키)으로 포커스를 이동해 조작할 수 있다', 'The TV remote (arrow keys) moves focus between controls'),
  f('F-M07-06', '§9.2', '추측하기 어려운 룸 토큰을 쓰고 룸이 끝나면 무효화한다', 'Room tokens are unguessable and invalidated when the room ends', 'security'),
  f('F-M07-07', '§9.1', '리모컨에서 댄스 코치 켜기·캐릭터·스킨을 바꿀 수 있다 (허용된 경우)', 'The remote can switch Dance Coach on and change its character and the skin when permitted'),
  f('F-M07-08', '§3.1', 'TV 화면은 큰 글씨와 분명한 포커스 표시를 사용한다', 'The TV layout uses large type and a clear focus indicator'),
  f('F-M07-09', '§9.1, §12', '휴대폰 홈에서 TV와 차에 연결하는 방법을 순서대로 알려 주고, TV의 숫자를 바로 입력할 수 있으며, 휴대폰이 스스로 TV 화면이 되지 않는다. TV에는 짧은 주소(/tv)만 치면 된다', 'The phone home explains step by step how to connect a TV or a car, takes the code of the TV, and never turns into the TV by itself; the TV needs only the short address /tv'),

  // ---- M08 룸 ----------------------------------------------------------------------------
  f('F-M08-01', '§10', '룸 생성, QR·코드로 참여, 닉네임 입력', 'Create a room, join by QR or code, enter a nickname', 'critical'),
  f('F-M08-02', '§10', '참여자 목록과 예약자 표시', 'Member list and reserver names'),
  f('F-M08-03', '§9.2, §10', '호스트와 게스트의 권한을 구분한다', 'Host and guest permissions are separated', 'security'),
  f('F-M08-04', '§10', '호스트가 사용자를 내보낼 수 있다', 'The host can remove a member'),
  f('F-M08-05', '§10', '룸 종료', 'End the room'),
  f('F-M08-06', '§10', '서버가 재시작돼도 룸 상태가 복구된다', 'Room state survives a server restart'),
  f('F-M08-07', '§10', '중복 접속과 잘못된 코드를 처리한다', 'Duplicate connections and bad codes are handled', 'security'),
  f('F-M08-08', '§10', '여러 사람이 동시에 조작해도 상태가 일관된다', 'State stays consistent under concurrent actions', 'critical'),

  // ---- M09 마이크 ------------------------------------------------------------------------
  f('F-M09-01', '§11', '마이크 권한 요청, 켜기·끄기, 연결 상태 표시', 'Microphone permission, on / off and connection status'),
  f('F-M09-02', '§11', '지연 시간을 측정해 보여주고, 지연이 크면 실시간 품질을 보장하지 않는다고 알린다', 'Latency is measured and shown; high latency is disclosed'),
  f('F-M09-03', '§11', '하울링 주의 안내', 'Feedback (howling) warning'),
  f('F-M09-04', '§11', '지원되지 않는 환경을 감지하고 일반 노래방으로 계속 사용할 수 있다', 'Unsupported environments are detected and normal noraebang keeps working'),
  f('F-M09-05', '§11', '룸을 통한 WebRTC 연결 신호 교환', 'WebRTC signalling through the room'),
  f('F-M09-06', '§11', '휴대폰마다 따로 정하는 에코(울림만 두 가지 포함)와 목소리 6가지, 원래 목소리는 늦추지 않는다', 'Echo steps (two of them hall only) and six voice tones, set on each phone; the plain voice is not delayed'),
  f('F-M09-08', '§11', '실제 지연을 짧은 소리로 재서 보여준다', 'The real delay is measured with short tones and shown'),
  f('F-M09-07', '§11', '마이크 테스트: 짧게 녹음해 고른 소리로 들어 본다', 'Microphone test: record briefly and hear it with the chosen sound'),
  f('F-M09-09', '§11', '휴대폰 안에서 반주와 목소리를 가려내고 부른 음의 높이를 읽는다 (D-254)', 'The phone itself tells the voice from the music and reads the sung notes'),
  f('F-M09-10', '§11', '노래 점수: 음정, 음 유지, 부른 양. 부르지 않으면 점수가 없고, 원곡 멜로디와 비교한 척하지 않는다 (D-254)', 'Singing score from pitch, held notes and amount; none without singing, and never presented as a comparison with the melody'),
  f('F-M09-11', '§11', '부른 음이 방에서 들리는 반주의 조와 맞는지 본다. 조가 또렷하지 않으면 그 항목을 쓰지 않는다 (D-254)', 'Whether the sung notes belong to the key of the music in the room; left out when that key is unclear'),
  f('F-M09-12', '§11', '한 곡을 들은 결과(점수, 부른 음의 길, 가장 잘 부른 부분)를 방의 화면에 보내고, 받은 쪽은 내용을 확인하고 쓴다 (D-254)', 'The result of one song goes to the screen of the room, which checks what it receives'),
  f('F-M09-13', '§11', '노래가 끝나면 다음 곡 전에 점수를 보여 준다. 플레이어를 가리지 않고, 방의 휴대폰에도 나온다 (D-254)', 'After the song and before the next one the score is shown, never over the player, and on the phones of the room'),
  f('F-M09-14', '§11', '안드로이드 시험판: 사이트를 바꾸지 않고 앱이 직접 연 마이크를 방의 화면으로 보낸다 (D-256)', 'Android trial app: the microphone the app opens itself goes to the screen of the room, with no change to the site'),
  f('F-M09-15', '§11', '뒤늦게 몰려온 목소리를 화면이 버려서 그 뒤의 목소리가 늦어지지 않게 한다 (D-259)', 'The screen leaves out sound that comes too late, so that the voice after it is not late too'),

  // ---- M10 차량 --------------------------------------------------------------------------
  f('F-M10-01', '§12', '큰 버튼 화면에서 검색·예약·재생 제어·현재 곡 확인', 'Large-button screen for search, reservations, playback and the current song'),
  f('F-M10-02', '§12', '운전자 안전 안내를 확인해야 시작한다', 'A driver safety notice must be acknowledged first'),
  f('F-M10-03', '§12', '잠금 화면·백그라운드 재생 제한을 알리고 블루투스를 제어한다고 표시하지 않는다', 'Lock-screen / background limits are disclosed; no claim of controlling Bluetooth'),
  f('F-M10-04', '§12', '지원 기기에서 화면 꺼짐을 방지한다', 'The screen is kept awake on supported devices'),

  // ---- M11 스킨 --------------------------------------------------------------------------
  f('F-M11-01', '§13.1, §13.2', 'Premium Dark(기본)·Neon Club 스킨을 제공하고 선택 즉시 적용한다', 'Premium Dark (default) and Neon Club skins; a choice applies immediately'),
  f('F-M11-02', '§13.4', '색상·글꼴·간격·둥근 정도·그림자·움직임을 디자인 토큰으로 정의하고 대비를 자동 검사한다', 'Colors, fonts, spacing, radius, shadow and motion are design tokens with automatic contrast checks'),
  f('F-M11-03', '§13.4', '스킨 선택을 브라우저에 저장하고 첫 화면부터 적용한다', 'The chosen skin is stored locally and applied from the first paint'),
  f('F-M11-04', '§13.3, §17', '관리자가 스킨 사용 여부·기본 스킨·색상을 관리하며 읽기 어려운 색은 거부된다', 'The operator manages enabled skins, the default and colors; unreadable colors are rejected'),
  f('F-M11-05', '§19.4', '스킨이나 화면 크기를 바꿔도 화면이 잘리거나 가로로 밀리지 않는다', 'No clipping or sideways scrolling when the skin or screen size changes'),
  f('F-M11-06', '§13.4', 'TV 화면은 같은 디자인 토큰으로 별도 배치를 쓴다', 'The TV layout is separate but shares the same tokens'),

  // ---- M12 댄스 코치 ---------------------------------------------------------------------
  f('F-M12-01', '§14.1', '화면을 뮤직비디오·가사·댄스 캐릭터·조작 버튼 영역으로 나눈다', 'Split screen: video, lyrics, dance character, controls'),
  f('F-M12-02', '§14.2', '난이도를 고르지 않는다: 익힌 원곡 안무를 다리·회전까지 그대로 춘다 (D-151 사용자 결정, 작업지시서 §14.2 대체)', 'No difficulty to choose: the learned original choreography is danced in full, legs and turns included (D-151, replaces §14.2)', 'critical'),
  f('F-M12-03', '§14.3', '구간 반복과 시작 위치 선택', 'Section repeat and start position'),
  f('F-M12-04', '§14.3', '동작별 안내 표시', 'Per-move guidance'),
  f('F-M12-05', '§14.3', '거울 보기', 'Mirror view'),
  f('F-M12-06', '§14.3', '속도 조절', 'Speed control'),
  f('F-M12-07', '§14.3', '연습 진행률', 'Practice progress'),
  f('F-M12-08', '§14.4', '곡별 안무 지원 상태(전체·일부·기본 연습 동작만·미지원)를 표시한다', 'Per-song support status: full / partial / basic practice only / unsupported'),
  f('F-M12-09', '§14.3', '곡의 박자에 맞춘다 (박자 직접 맞추기 포함)', 'Moves follow the song tempo (including tap tempo)'),
  f('F-M12-10', '§16', '사용자가 동의한 경우에만 카메라를 켠다', 'The camera is only enabled after explicit consent', 'security'),
  f('F-M12-11', '§16', '관절 위치로 팔 동작 유사도·몸 방향·타이밍을 비교하고, 팔 동작과 몸 방향으로 점수를 낸다 (D-136)', 'Joint positions are compared for arm similarity, body direction and timing; arms and direction give the score (D-136)'),
  f('F-M12-12', '§16', '분석 결과는 참고용임을 알리고 카메라 영상을 서버에 저장하지 않는다', 'Results are marked as reference only and camera video never reaches the server', 'security'),
  f('F-M12-13', '§16', '카메라가 없어도 댄스 코치를 쓸 수 있다', 'Dance Coach works without a camera'),
  f('F-M12-14', '§14.1', '노래의 안무 영상을 두 번째 YouTube 플레이어로 띄우고, 사용자가 재생하면 노래방 영상에 맞춰 자동으로 싱크한다', "The song's choreography video plays in a second YouTube player that the user starts and that then follows the karaoke video"),
  f('F-M12-15', '§14.1', '운영자 화면에서 안무 영상(공식 플레이어, 이 탭 화면 공유)의 센터 댄서 동작(손목 포함)을 익혀 안무 영상 기준으로 저장한다 (시험판, D-100·D-101)', 'The coach learns the moves of the centre dancer of a dance video on the operator\'s screen (official player, this tab shared), and stores them per dance video (trial, D-100, D-101)'),
  f('F-M12-16', '§14.1', '많이 부른 노래부터 안무 영상을 자동으로 이어서 익히고, 댄서가 잘 보인 곡은 저장, 나머지는 운영자 확인 목록에 남긴다 (D-102)', 'Automatic learning goes through the dance videos of the most sung songs, saves what saw the dancer well and leaves the rest for the operator to check (D-102)'),
  f('F-M12-17', '§14.1', '댄스 코치는 원곡 안무를 익힌 노래만 추고(익히지 않은 곡은 그렇게 안내), 검색·예약 목록에 "댄스" 표시를 하며, 시작 시점은 ±0.1·±1초 버튼으로 맞춘다 (D-104)', 'Dance Coach dances only songs whose original choreography was learned (others say so), marks them "Dance" in search and queue lists, and its start is shifted with ±0.1 s / ±1 s buttons (D-104)'),
  f('F-M12-18', '§14.1', '안무를 익힐 때 깊이 값 흔들림을 줄이고 앞 장면에서 이어 맞추며(정면 우선), 저장 전에 튀는 값을 걸러 내고, 흔들림·사람 바뀜·안 보임 비율을 기록해 기준을 넘으면 자동 저장하지 않고 검토로 보낸다 (D-105). 여러 명이 같은 동작을 하면 그들의 공통 자세로 맞추고, 잘못 잡힌 장면은 버리고 이어 채운다 (D-106)', 'Learning steadies depth, continues from the previous frame (facing front first), drops spikes before saving, and records jitter, dancer switches and unclear share; automatic learning sends results over the limits to review instead of saving them (D-105). Several dancers doing the same move are read together, and misread frames are dropped and filled in (D-106)'),
  f('F-M12-19', '§14.1', '댄스 탭에 "댄스 코치 가능한 노래"(원곡 안무를 익힌 노래방 영상, 곡마다 하나) 목록을 보이고 바로 재생·예약할 수 있으며, 노래가 재생 중이면 목록은 접혀 있다 (D-105)', 'The dance tab lists the songs Dance Coach can dance (learned noraebang videos, one per song) to play or reserve; while a song plays the list is folded (D-105)'),
  f('F-M12-20', '§14.1', '자동 익히기는 원곡 안무 영상 외에 1인 안무 영상(커버)도 한 번 더 찾고(좌우 반전 영상 제외), 후보마다 잠깐 재생해 사람 수를 세어 가장 적은 영상(같으면 1인 영상)을 익힌다 (D-107)', 'Automatic learning also looks for one person dancing the song (covers, mirrored ones left out), counts the dancers in each candidate for a moment and learns the one with the fewest (one person first on a tie) (D-107)'),
  f('F-M12-21', '§14.1', '안무 영상은 고정 카메라(연습 영상·고정캠)를 먼저, 뮤직비디오·무대·무빙 버전은 뒤에 고르고, 익히는 중 카메라 앵글이 바뀌면 바뀐 직후 자세는 버리고 너무 자주 바뀌면 검수로 보낸다. 플래시·조명·흔들림은 앞뒤 그림을 보고 전환과 가른다(D-179). 저장 전 떨림은 One Euro 필터로 줄인다 (D-109)', 'Choreography videos filmed by a fixed camera come first, music videos, stages and moving versions last; while learning, poses right after a camera cut are dropped, too many cuts send the video to review (a flash, a lamp or a shaking camera is told from a cut by the pictures around it, D-179), and jitter is filtered (One Euro) before storing (D-109)'),
  f('F-M12-22', '§14.1', '운영자가 안무 영상 링크만 넣으면 그 영상 제목으로 노래방 목록에서 곡을 찾아 "이 곡이 맞나요?" 후보를 보이고, 고른 곡(채널마다 한 영상, 같은 곡의 다른 버전 포함)이 저장할 때 그 안무와 연결된다. 못 찾으면 노래방 영상 링크를 직접 넣는다 (D-110)', 'The operator pastes only a dance video: its title is matched with the noraebang catalogue and the songs are offered ("Is it this song?"); the chosen song (one video per channel, other versions too) is linked to the dance when saved; when nothing is found the noraebang link is entered by hand (D-110)'),
  f('F-M12-23', '§14.1', '잘못 연결된 노래방 영상은 익힌 안무를 지우지 않고 연결만 끊을 수 있다. 자동 익히기로 익힌 곡의 연결은 검색 결과가 지워져도 남는다 (D-110 검토 수정)', 'A wrong noraebang link is cut without removing what was learned; links of automatically learned songs outlive the deleted search results (D-110 review fix)'),
  f('F-M12-24', '§14.1', '운영자가 곡마다 익힌 안무가 시작하는 시간을 정해 두면 손님 화면이 그 값을 쓰고, 손님의 ±조정은 그 위에 더해진다 (D-110 검토 수정)', "The operator sets per song where the learned moves start; the visitor's own shift is added on top (D-110 review fix)"),
  f('F-M12-25', '§14.1', '댄스모션검수는 할 일·완료·설정 탭으로 나뉘고, 목록이 길면 제목으로 찾으며, 줄을 누르면 그 영상이 열린다 (D-154에서 한 화면으로 합침)', 'The dance motion review is in tabs: to do, done and settings; a long list is searched by title, and a row opens its video (one screen since D-154)'),
  f('F-M12-26', '§14.1', '운영자가 1인 안무 영상 링크를 여러 개 붙여 넣거나 1인 안무 채널을 통째로 등록하면, 제목으로 노래방 곡을 찾아 검수 대기에 넣고 자동 익히기가 먼저 익힌다. 튜토리얼·거울 모드·쇼츠는 빠지고, 곡을 못 찾은 영상은 운영자가 곡을 고른다 (D-113)', 'The operator pastes many links of one person dancing or registers a whole channel of them; each is matched to its noraebang song from the title, waits in pending review and is learned first. Tutorials, mirrored videos and shorts are left out; the operator picks the song of those not matched (D-113)'),
  f('F-M12-27', '§14.1', '익힌 안무는 운영자가 노래방 영상과 시작 시간을 확인(시간 확인됨)한 곡만 손님에게 보이고 검수 완료로 옮겨진다. 확인 전에는 검수 대기의 "시간 맞춤 필요"에 남는다 (D-113)', 'Learned choreography is shown to visitors, and moves to Done, only for songs whose start the operator checked against the noraebang video; until then it waits under "Start to check" in pending review (D-113)'),
  f('F-M12-28', '§14.1', '스캔이 끝나면 자동 저장되고(이미 스캔한 영상은 업데이트로 알림), 링크를 붙여 넣거나 채널을 등록하면 곡을 찾은 안무 영상이 자동 스캔을 기다린다. 스캔하는 동안 영상을 크게 보이고 손·발까지 읽는다 (D-114, D-154)', 'A scan is saved automatically (a video scanned before is reported as updated), and the dance videos of pasted links and registered channels wait for the automatic scan once their song is found; while scanning the video is shown large and hands and feet are read (D-114, D-154)'),
  f('F-M12-29', '§14.1', '자동 익히기는 안무 영상을 끝까지 스캔하기 전에 몇 구간을 미리 보고 1인 영상(손·발 포함 몸 전체가 보이고, 크기가 알맞고, 화면 전환 없음. 사람이 없는 그림은 3분의 1까지 빼고 봄, D-179)만 스캔하며, 스캔 품질 점수(0~100)가 85점 이상인 것만 저장한다(D-189에서 90→85). 85점 미만은 시간 확인(공개)이 거부된다 (D-115, D-118)', 'Automatic learning looks at a few stretches of a dance video before scanning it and scans only one person dancing (whole body with hands and feet in view, a good size, no cuts; up to a third of the pictures may show nobody, D-179); only scans scoring 85 or more (0-100, 95 before D-118) are kept, and a start check (publishing) of a lower one is refused (D-115, D-118)'),
  f('F-M12-30', '§14.1', '같은 곡의 안무 영상을 다른 영상(다른 채널·다른 사람 포함)에서 또 학습하면 기존 안무와 박자·좌우 반전을 맞춰 비교하고, 동작이 일치하면 더 확실한 쪽에 합쳐 정확도를 높인다. 같은 채널 학습 수와 다른 채널 학습 수를 따로 표시하며, 다른 채널과 일치하면 "검증됨". 다르면 합치지 않고 이유를 보인다 (D-116)', 'When the same song is learned from another dance video (another channel or person too), it is aligned (offset, mirroring) and compared with what is kept; when the moves agree they are merged into the surer one. Videos learned from the same channel and from other channels are counted apart; agreeing with another channel marks it verified. A different dance is not merged and the reason is shown (D-116)'),
  f('F-M12-31', '§14.1', '자동 익히기는 많이 부른 곡과 먼저 익힐 가수 곡의 1인 안무 영상을 스스로 찾고(곡마다 검색 1번, 하루 곡 수는 설정, 기본 50곡), 제목으로 미리 거르지 않고(D-127) 미리 보기로 1인 영상인지 판단한다. 미리 보기에서 떨어진 영상은 확인 필요가 아니라 "자동으로 거른 영상"에 모이고, 확인 필요는 곡별로 하나로 묶인다. 95점 미만이면 0.75배·0.5배로 다시 스캔해 읽은 결과를 합친다 (D-117)', 'Automatic learning finds one person dancing the most sung songs and the priority singers\' songs by itself (one search a song, songs a day set by the operator, 50 by default); nothing is left out by its title any more (D-127): the short look tells who dances alone. Videos failing the short look go to "left out automatically" instead of waiting for the operator, and what waits is grouped by song. A scan under 95 is scanned again at 0.75x and 0.5x and the readings combined (D-117)'),
  f('F-M12-32', '§14.1', '직접 붙여 넣은 영상이나 등록한 채널의 영상은 자동 스캔이 넣은 순서대로 읽고, 곡을 모르는 영상은 익히지 않고 곡 확인 필요에서 기다린다. 다시 붙여 넣으면 실패했거나 건너뛴 영상을 다시 시도한다. 손님 화면에 "댄스코치 스킬 N점"으로 점수를 보이고 (D-118, D-154)', 'Videos pasted or of a registered channel are read by the automatic scan in the order they came; a video whose song is not known is not learned and waits under Song to pick. Pasting again retries a failed or skipped video. Visitors see the score as "Dance coach skill N" (D-118, D-154)'),
  f('F-M12-33', '§14.1', '스캔은 발을 뒤꿈치→발끝(발바닥 선)으로 읽어 평평한 발을 평평하게, 발끝 들기·내리기와 발 돌리기를 읽는다. 뒤꿈치가 안 보이면 예전처럼 발목→발끝으로 읽는다. 화면 캡처는 1초 30장이고, 스캔 미리보기는 뒤꿈치·발끝을 큰 점으로 보여 읽혔으면 채운 점, 못 읽었으면 빈 원으로 표시한다 (D-119)', 'The scan reads each foot along the sole, heel to toe, so a flat foot reads flat and a pointed, pulled-up or turned foot is read; without the heel the ankle is used as before. The tab is captured at 30 pictures a second, and the scan preview marks each heel and toe with a big dot, filled when read and an empty ring when not (D-119)'),
  f('F-M12-34', '§14.1', '익힌 안무의 노래방 영상 시작 시간을 두 영상의 소리로 자동으로 찾는다: 공식 플레이어로 안무 영상 20초, 노래방 영상 주변을 2배속으로 듣고(음 높이 12키 비교로 대략), 보통 속도로 다시 들어 박자(온셋)로 0.02초까지 맞춘다. 후렴처럼 비슷한 곳이 여럿이거나 구간마다 답이 다르면 확실하지 않다고 보고 찾은 값만 넣어 두며, 확실하고 85점 이상이면 바로 시간 확인(공개)한다. 소리는 운영자 컴퓨터에서 특징값으로만 바꾸고 저장·전송하지 않는다. 탭 소리가 없으면 공유 방법을 알린다 (D-120)', 'The start of a learned dance in its noraebang video is found from the sound of the two: the official player plays 20 s of the dance video and the noraebang video around it at 2x (pitch classes compared in 12 keys, roughly), then again at normal speed to fix it on the onsets to 0.02 s. When several places match about as well (a chorus) or the parts disagree it is not sure and only fills the value in; when sure and scored 85 or more the start is checked (published) at once. The sound is turned into features on the operator\'s computer only, never kept or sent. Without the tab\'s sound it says how to share it (D-120)'),
  f('F-M12-35', '§14.1', '운영자가 고른 대로(D-121) 댄스 익히기를 처음부터 다시 시작한다: 익힌 안무·곡 연결·넣은 영상·채널·실패 기록·익히기 설정을 지우고, 익힌 안무는 YouTube 제목 없이 백업 표에 남긴다. 손으로 만든 안무(쉬움·중간·어려움)와 손님 댄스 설정은 그대로 둔다 (D-121)', 'As the operator chose (D-121) the dance learning starts over: learned dances, their song links, the added videos and channels, the failed tries and the learning settings are cleared; the learned dances are copied to a backup table without the YouTube titles. The hand-made choreography (easy, medium, hard) and the visitors\' dance settings stay (D-121)'),
  f('F-M12-36', '§14.1', '검수에서 "목록에서 빼기"를 누른 영상은 익힌 안무를 지우고 모든 목록에서 빠지며, 다시 붙여 넣거나 채널을 다시 읽어도 돌아오지 않는다. "비슷한 곡 더 찾기"는 운영자가 쓴 말로 노래방 목록에서 곡을 찾는다 (D-122)', 'A video the operator takes off the lists loses what was learned from it and stays off, even when pasted again or its channel is read again. "Find similar songs" searches the noraebang catalogue with the words the operator types (D-122)'),
  f('F-M12-37', '§14.1', '익힌 안무마다 품질 점수의 네 부분(몸 보임 40, 관절 정확도 25, 흔들림 없음 20, 한 사람·한 카메라 15)과 5초 구간별 댄서가 보인 비율을 그래프로 보여 주고, 80% 미만인 약한 구간을 이어서 알려 준다 (D-122)', 'Each learned dance shows the four parts of its score (dancer seen 40, joints read surely 25, steady 20, one person and one camera 15) and, every five seconds, the share of frames with the dancer seen; stretches under 80% are joined and named as weak (D-122)'),
  f('F-M12-38', '§14.1', '안무를 1초에 30장으로 저장하고, 장면마다 팔·다리·머리가 보인 정도, 손가락 굽힘(손이 충분히 크게 보일 때만 손 부분을 잘라 다시 읽음)과 얼굴 표정을 함께 저장한다. 손가락·표정 읽힘은 품질 화면에 따로 보이고, 손이 읽히는 영상에서 손이 약한 구간은 다시 스캔할 때 천천히 본다 (D-123)', 'Choreography is stored at 30 frames a second, with how well the arms, legs and head were seen in each frame, the bend of the fingers (read again from a crop of each hand, only when it is large enough) and the facial expression; the fingers and face read are shown apart in the quality panel, and stretches with weak hands are looked at again, slower, in a video whose hands can be read (D-123)'),
  f('F-M12-39', '§14.1', '스캔에서 어떤 팔·다리·머리가 잘 안 보인 장면은(보임 50 미만), 0.5초 안 앞뒤에 그 부위가 잘 보인 장면(70 이상)이 있으면 그 부위의 각도만 앞뒤로 이어 채운다. 설정에서 켜면 두 번째 모델(RTMW)로 1초 10번 다시 읽어 두 모델이 같은 자리로 본 관절은 평균하고, 다르게 본 관절은 잘 안 보인 것으로 표시한다 (D-124)', 'In a scan, a frame where an arm, leg or the head was seen unsurely (under 50) takes that part\'s angles, and only those, from surely seen frames (70 or more) on both sides within half a second; when switched on, a second model (RTMW) reads the dancer again 10 times a second, joints both models place alike are averaged and joints they disagree on are marked unsure (D-124)'),
  f('F-M12-40', '§14.1', '자동 익히기는 기본으로 붙여 넣은 영상과 등록한 채널의 영상만 익힌다. 많이 부른 곡·우선 가수 곡 검색은 설정에서 켤 때만 한다. 실제 사이트에서 로그인 없이 익힐 차례의 출처별 개수(제목·ID 없음)를 /api/dance/learn-status로 확인할 수 있다 (D-128)', 'Automatic learning learns only pasted videos and registered channels\' videos by default; searching the sung and priority singers\' songs happens only when switched on. The live queue\'s counts by source (no titles or ids) can be checked without signing in at /api/dance/learn-status (D-128)'),
  f('F-M12-41', '§14.1', '거울모드(좌우 반전) 안무 영상도 넣을 때 빼지 않고 익히며, 익힌 동작은 좌우를 되돌려(포즈·부위별 보임·손) 원래 안무로 저장한다 (D-129)', 'Mirrored dance videos are no longer left out: what is learned from them is turned back (poses, how well each side was seen, the hands) to the original dance (D-129)'),
  f('F-M12-42', '§14.1', '안무 영상 제목의 곡이 검수 채널 목록에 아직 없으면, 노래 검색으로 노래방 영상을 찾아 곡을 맞춘다(다시 맞춰 보기 한 번에 최대 40번, 비슷한 곡 더 찾기 포함) (D-130)', 'When the reviewed channels\' lists do not hold the song a dance title names yet, the song search finds its noraebang video (at most 40 searches a "match again", and in "find similar songs") (D-130)'),
  f('F-M12-43', '§14.1', '노래 검색 결과에서 같은 곡을 여러 방식으로 쓴 노래방 영상(MR, 키 변경, 괄호 속 이름, 가수·곡 순서)은 한 곡으로 묶고, 믿을 수 있는 채널의 원래 버전을 먼저 고른다 (D-132)', 'In the song search results, noraebang videos writing one song in different ways (MR, key changes, names in brackets, singer and song order) are one song, and a trusted channel\'s ordinary version is chosen first (D-132)'),
  f('F-M12-51', '§14.1', '안무 영상에는 일반 반주를 먼저 연결한다. 검수 목록에 다른 버전(멜로디제거·코러스·키 변경)만 있으면 노래 검색으로 일반 반주를 더 찾고, 이미 다른 버전에 연결된 곡은 일반 반주로 바꾸며 그때까지 작업하지 않는다. 같은 채널의 길이가 같은 반주면 시작 시간·확인·공개를 그대로 옮기고, 아니면 새로 맞출 때까지 손님에게는 지금 것을 보인다 (D-153, D-194)', 'Dance videos are linked to the ordinary backing track first. When the reviewed lists have the song only in another version (melody removed, chorus, another key), the song search is asked for the ordinary one; songs linked to another version are changed to it and not worked on before. With the same channel and length the start, the confirmation and what visitors see go with it; otherwise visitors keep what they have until the new one is timed (D-153, D-194)'),
  f('F-M12-44', '§14.1', '곡 맞추기는 새 영상을 더 찾지 않고 가진 정보(노래방 목록과 한 번의 검색 결과)를 합쳐 여러 방면으로 맞추고(가수·곡 순서, 같은 곡 표기, 같은 점수면 춤 제목의 단어), 맞춘 곡은 노래방 영상 제목과 함께 다시 확인(sure/check)한다 (D-133)', 'Song matching finds no further videos: it weighs what it has (the lists and one search) several ways (singer and song order, one song however written, the dance title\'s words on a tie), and each match is looked at again with its noraebang video title (sure/check) (D-133)'),
  f('F-M12-45', '§14.1', '익히기·검토 때 영상마다 검토 상황표(인원, 전신(손·발), 크기, 조명, 몸 방향, 의상(추정), 화질, 카메라 전환)를 잰 값과 판정(좋음·주의·나쁨)으로 보여 주며, 직접 넣은 영상은 이 표로 거르지 않는다. 카메라 전환은 춤추는 사람이 보인 뒤부터 세고, 읽는 중에는 1분을 읽은 뒤에 판정한다. 영상 옆 검은 띠는 재지 않고, 몸 방향은 판정 없이 보여 주기만 한다 (D-135, D-178, D-179)', 'While learning and reviewing, each video shows a check sheet (people, whole body with hands and feet, size, light, body facing, clothes (estimate), picture quality, camera cuts) with what was measured and a verdict; videos put in by the operator are never left out by it. Cuts are counted once the dancer has been seen, and judged only after a minute while reading. Black bars beside the video are left out, and body facing is shown without a verdict (D-135, D-178, D-179)'),
  f('F-M12-46', '§16', '카메라 점수는 모든 휴대폰이 노래의 같은 순간(노래 1초에 2번)에 찍은 사진으로만 내고, 사진마다 찍은 순간의 노래 위치를 붙여 순서대로 빠짐없이 읽는다. 휴대폰은 시험 읽기로 빠름·중간·느림으로 나뉘고 빠를수록 사이 사진을 더 읽어 실시간 힌트에만 쓴다. 점수는 동작만으로 내고, 박자는 말(맞음·약간·많이 늦음/빠름)로만 알리며 확실하지 않으면 "판단 어려움"으로 둔다 (D-136)', 'The camera score counts only pictures taken at the same moments of the song on every phone (two per song second); each picture carries the place of the song when it was taken and all are read in turn. Phones are sorted fast/medium/slow by trial readings and faster ones read more in-between pictures for live hints only. The score comes from the moves alone; timing is told as a word and as "not sure" when it cannot be told (D-136)'),
  f('F-M12-47', '§14.1', '안무영상검수: 노래방 영상마다 길이가 맞는 안무 영상(가수 본인·커버)을 자동으로 찾아 짝짓고(쇼츠·1절·모음은 따로 뺌), 두 영상을 같이 재생해 시작 시간을 맞춘 뒤 운영자가 O로 확인한 것만 손님이 골라 같이 볼 수 있다. 그중 혼자 추는 영상은 춤 점수용으로 표시한다 (D-138)', 'Dance video review: for each karaoke video, dance videos of its length (the singer or covers) are found and matched (shorts, first verses and medleys set apart), both are played together to set the start, and visitors choose among those the operator confirmed. Those of one person are marked for the dance score (D-138)'),
  f('F-M12-48', '§14.1', '댄스모션검수: 안무영상검수에서 보낸 1인 안무 영상의 동작을 차례로 읽고, 영상과 읽은 동작을 나란히 재생하며 의심 구간(안 보임·잘 안 보임·떨림·다른 영상과 다름)을 5초 단위로 이유와 함께 보여 준다. 사람이 O를 눌러야 점수에 쓰이고, X면 의심 구간을 천천히 다시 읽어 나을 때만 바꾼다 (D-139)', 'Dance motion review: the moves of the one-person dances sent on from the dance video review are read one after another; the video and the moves play side by side, with the doubtful five-second stretches (not seen, seen unsurely, shaking, another video differs) and why. They are used for the score only after a person presses O; X reads the doubtful stretches again, slower, and replaces them only when better (D-139)'),
  f('F-M12-49', '§14.1', '스캔은 코와 귀로 고개 방향을 읽어 앞을 보는 사람을 앞을 보는 것으로 익히고(예전에 익힌 곡은 읽을 때 고개를 바로잡음), 1초에 두 번 오가는 빠른 동작도 남긴다 (D-151)', 'The scan reads where the head points from the nose and the ears, so a person looking ahead is learned as looking ahead (dances learned earlier are set level when read), and moves that go there and back twice a second are kept (D-151)'),
  f('F-M12-50', '§14.1', '댄스모션검수는 영상 위에 끝난 단계와 지금 할 일 하나를 큰 버튼으로 보인다. 스캔이 끝나면 "스캔 완료"와 함께 다음 단계(시간 맞추기 또는 완료하기)와 다시 스캔을 나란히 보이고, 시간 맞추기는 그 영상을 바로 열고 돌아오는 버튼을 준다 (D-152)', 'The dance motion review shows, above the video, the steps finished and the one thing to do now as a large button. When a scan ends it says so, with the next step (timing or finishing) and "scan again" side by side; timing opens that very video and offers the way back (D-152)'),
  f('F-M12-53', '§14.1', '소리로 찾은 시작 시간이 확실하지 않으면 손님에게 공개 중인 안무의 시간과 공개를 바꾸지 않는다. 안무영상검수와 댄스모션검수에서 영상이 재생되지 않으면 영상 아래에 이유와 "다시 시도" 버튼을 보인다 (D-156)', 'A start the sound only guesses never changes the start, or the showing, of a dance visitors have. In the dance video and motion reviews a video that does not play is said under the videos, with why and a "Try again" button (D-156)'),
  f('F-M12-54', '§14.1', '댄스모션검수는 노래방 영상, 안무 영상, 읽은 동작, 캐릭터를 네 칸으로 함께 재생하고, 칸마다 프로그램이 찾은 이상과 문제 버튼을 보인다. 버튼을 누르면 무엇이 바뀌는지 알린 뒤 일반 반주로 바꾸기, 다음 안무 영상, 다시 스캔, 좌우 바꾸기 등을 한다. 찾은 문제와 한 일을 기록해 같은 원인의 다른 곡도 고치고, 문제가 잦은 채널은 자동으로 고를 때 뒤로 미루며, 남은 문제를 많은 순서로 보인다 (D-157)', 'The dance motion review plays the karaoke video, the dance video, the moves read and the character together in four panels. Each shows what the program found wrong and buttons for its problems; a press says what will change, then does it (ordinary backing track, next dance video, scan again, left and right). What was found and done is kept: other songs with the same trouble are put right too, channels often wrong are chosen last, and what is left is listed, most frequent first (D-157)'),
  f('F-M12-55', '§14.1', '같은 곡의 다른 안무 영상을 더 스캔할 수 있고, 몇 번째 영상인지와 몇 번 스캔했는지 보인다. 같은 안무인 영상이 3개 이상이면 다수가 같게 춘 동작을 맞는 동작으로 보고 혼자 다른 팔다리만 고친다. 손님이 쓰는 안무는 운영자가 누를 때까지 바꾸지 않는다 (D-157)', 'More dance videos of a song can be scanned; each shows which one of the song it is and how often it was scanned. With three or more of the same choreography, what most of them do is taken as right and only a limb that stands alone is changed; a dance visitors have is not changed until the operator asks (D-157)'),
  f('F-M12-66', '§14.1', '"완성된 댄스곡"에서 곡마다 노래방 영상, 안무 영상, 읽은 동작, 캐릭터를 그 자리에서 같이 재생해 볼 수 있다. 완료한 노래는 등록하지 않은 채널의 노래방 영상이어도 손님 목록에 나오고, 제목과 가수는 채널마다 순서가 달라도 바르게 보인다 (D-171)', 'In "Finished dance songs" each song\'s karaoke video, dance video, moves and character are played together in its row. A finished song is on the visitors\' list even with a karaoke video of a channel that is not registered, and its title and singer are told apart whichever a channel puts first (D-171)'),
  f('F-M12-56', '§14.1', '"완성된 댄스곡" 메뉴는 손님이 춤출 수 있는 노래를 채널과 관계없이 한 곡에 한 줄로 보인다. 노래와 가수로 찾고, 다시 스캔하거나 영상을 더 비교할 곡만 모아 보고, 운영자가 만든 분류를 붙인다 (D-158)', 'The "Finished dance songs" menu lists the songs visitors can dance, one line a song whatever its channels: found by title or singer, narrowed to those whose moves can get better, and put into groups of the operator (D-158)'),
  f('F-M12-57', '§14.1', '이미 완성된 노래가 다른 노래방 영상으로 또 들어오면 알리고, 운영자가 누르면 그 안무 영상을 완성된 곡에 합친다. 다른 노래라고 하면 다시 묻지 않는다 (D-158)', 'A finished song that comes in once more with another karaoke video is said; on a press its dance videos go to the finished song. Said to be another song, it is not asked again (D-158)'),
  f('F-M12-58', '§14', '댄스 코치 영역의 글자와 노래 카드의 표시(노래방 반주, 댄스 등)는 눌러도 글자가 선택되지 않아, 휴대폰 크롬의 단어 사전 창이 뜨지 않는다 (D-159)', 'Words in the Dance Coach area and the labels on song cards are not selected when pressed, so Chrome on a phone does not open its dictionary sheet (D-159)'),
  f('F-M12-59', '§14.1', '안무영상검수에서 링크로 넣은 영상이 바로 골라진다. 우리 사이트에서 재생이 거부된 안무 영상이면 "거의 다 됐습니다" 대신 "이 영상 빼고 다음 영상 보기"를 보인다 (D-160)', 'In the dance video review a pasted video is opened at once. A dance video refused by the player offers "leave it out, see the next one" instead of "nearly done" (D-160)'),
  f('F-M12-60', '§14.1', '여러 명이 나오는 안무 영상은 "사람 골라 스캔"으로 따라갈 사람을 눌러 스캔한다. 장면이 바뀌거나 놓치거나 두 사람이 겹쳤다 떨어지면 영상을 멈추고 다시 묻는다 (D-160)', 'In a dance video of several people the operator presses whom to scan. After a camera cut, a loss from sight or two covering each other the video stops and it is asked again (D-160)'),
  f('F-M12-61', '§14.1', '안무영상검수의 작업 버튼은 이름이 적힌 그 곡을 안무 1개, 뮤직비디오 1개, 모션 스캔 1번까지 이어서 하고, 확인할 춤을 연다. 막힌 곡은 이유와 함께 보류하고 대기 중인 다음 곡을 한다 (D-165)', 'The work button names its song and takes it through one dance, one music video and one scan, then opens the dance to be checked. A song that gets stuck is put on hold with the reason and the next waiting song is taken up (D-165)'),
  f('F-M12-63', '§14.1', '목록에서 막힌 곡을 서버가 스스로 고친다. 재생 안 되는 노래방 영상은 바꾸고, 안무 영상이 없으면 다시 찾는다. 새 곡은 넣지 않고, 같은 방법을 되풀이하지 않으며, 손님 몫의 검색은 쓰지 않는다. 관리자 화면에서는 버튼 한 번으로 남은 곡의 시간 맞추기와 스캔을 이어서 한다 (D-168)', 'The server puts stuck songs of the list right by itself: a karaoke video that does not play is changed and missing dances are looked for again. It adds no song, does not repeat what did not help and leaves the visitors\' part of the day\'s searches. On the operator\'s screen one press times and scans the songs that are left, one after another (D-168)'),
  f('F-M12-62', '§14.1', '노래와 춤의 시작 시간이 불확실해도 중간에 O·X를 묻지 않고 모션 스캔까지 한다. 마지막에 두 영상 소리를 같이 듣고 "완료하기"를 한 번 누르면 박자와 동작이 함께 확인된다. 라인댄스는 다른 안무가 없을 때만 쓴다 (D-167)', 'A dance whose start is not sure is scanned without asking O or X in between. At the end both videos are heard together and one press of "Finish" confirms the timing and the moves. A line dance is taken only when there is no other dance (D-167)'),
  f('F-M12-64', '§14.1', '안무 영상은 1인 안무를 먼저, 그중 노래방 영상과 길이가 5초 안으로 같은 것, 다음은 길이가 가까운 순서로 고른다. 길이를 몰랐던 영상은 다시 읽어 짧은 영상(쇼츠, 1절)을 뺀다 (D-169)', 'Of the dance videos one person comes first, then those within five seconds of the karaoke video, then the closest in length. A length that was not known is asked for again, so that short ones are left out (D-169)'),
  f('F-M12-65', '§14.1', '안무영상검수의 어느 작업 버튼으로 시작해도 스캔이 끝나면 다음 곡으로 저절로 넘어간다. 서버 연결이 잠깐 끊기거나 한 곡이 실패해도 멈추지 않고, 끝나면 완료할 춤을 연다 (D-170)', 'Whichever button starts the work, the next song follows by itself after a scan. A server away for a moment or a song that fails does not stop it; at the end the dances to finish are opened (D-170)'),
  f('F-M12-67', '§14.1', '스캔은 두 발과 골반이 함께 떠올랐다 떨어지는 점프를 읽어 캐릭터가 같은 때에 뛰게 한다. 한 발 들기, 뒷걸음, 발 오독, 카메라가 위아래로 움직인 것은 점프로 세지 않는다 (D-173)', 'The scan reads jumps, both feet and the hips going up and falling back, and the coach leaves the floor at the same time. A lifted leg, a step back, a misread foot or a camera moving up or down is no jump (D-173)'),
  f('F-M12-68', '§14.1', '스캔은 허벅지를 안팎으로 돌린 것(무릎을 모으거나 여는 동작)을 읽어 캐릭터의 무릎과 발이 그 방향으로 간다. 곧게 편 다리에서는 돌린 값이 멋대로 커지지 않고, 전에 배운 안무는 그대로 춘다 (D-174)', 'The scan reads the turn of the thighs (knees together or opened), and the knees and feet of the coach go that way. On a straight leg the turn does not wander, and choreography learned before dances as it did (D-174)'),
  f('F-M12-69', '§14.1', '서버가 고칠 곡이 남아 있는 동안에는 10분마다 자기 주소에 접속해 무료 서버가 잠들지 않는다. 남은 것이 없으면 잠들게 두고, 한 달에 500시간까지만 깨운다 (D-175)', 'While songs are left that the server can put right, it visits its own address every ten minutes so that the free server does not fall asleep. With nothing left it may sleep, and it keeps itself awake for 500 hours a month at most (D-175)'),
  f('F-M12-70', '§14.1', '85점 이상으로 스캔한 춤은 완료하기를 누르지 않아도 손님에게 가고 완성된 댄스곡의 검수할 것에 남는다. 프로그램이 의심하는 곳은 표시만 하고, 사람이 문제라고 누른 춤과 손님에게서 내린 춤은 저절로 완료하지 않는다 (D-181)', 'A dance scanned with 85 or more goes to visitors without a press and is listed to be reviewed. What the program doubts is only marked; what a person said is wrong or took back is not finished by itself (D-181)'),
  f('F-M12-71', '§14.1', '완성된 댄스곡에서 괜찮음을 누르거나, 반려해 다시 스캔하거나 다른 안무 영상을 찾게 한다. 반려한 춤은 바로 손님에게서 내려가고, 새로 스캔하기 전에는 같은 결과로 다시 완료되지 않는다 (D-181)', 'A finished dance is said to be right, or turned down to be scanned again or to get another video. Turned down it leaves visitors at once and is not finished again from the same scan (D-181)'),
  f('F-M12-72', '§14.1', '스캔 결과(상황표, 점수, 의심 구간, 문제)를 비밀번호 없이 읽기만 하는 주소가 있다. 따로 정한 열쇠(REPORT_KEY, 24자 이상)가 있어야 열리고, 열쇠를 정하지 않으면 주소가 없으며, 그 열쇠로는 아무것도 바꾸거나 다른 관리자 자료를 볼 수 없다 (D-182)', 'What the scans found (check sheets, scores, doubtful stretches, problems) can be read, and only read, without the password: a key of its own (REPORT_KEY, 24 characters or more) opens it, without one it does not exist, and the key changes nothing and opens no other operator data (D-182)'),
  f('F-M12-73', '§14.1', '서버가 영상을 찾지 못한 곡은 "찾아 줄 곡" 한 목록에 이유와 함께 모인다. 유튜브 검색을 열고, 링크를 넣거나, 댄스곡이 아니면 빼고, 되돌릴 수 있다. 쓸 수 없는 링크는 이유를 말한다 (D-183)', 'Songs the server found no video for are on one list with the reason: YouTube is searched, a link is given, or the song is taken off as no dance song and can be put back. A link that does not do is refused with the reason (D-183)'),
  f('F-M12-74', '§14.1', '"찾아 줄 곡"에는 링크 찾기만 보이고 다른 곡의 작업 버튼과 알림은 없다. 화면 공유가 안 되는 휴대폰에는 스캔 시작 버튼 대신 PC에서 하라는 안내가 보인다 (D-184)', 'The list of songs to find shows only that work, no start button or message of another song. A phone, which cannot share its screen, is told to scan on a computer in place of the start button (D-184)'),
  f('F-M12-75', '§14.1', '예전 기준으로 "몸이 잘림"이라 걸러진 안무 영상은 새 기준으로 한 번 다시 본다. 사람이 정한 것과 새 기준으로 본 것은 그대로다 (D-186)', 'Dance videos the old rules called cut off are looked at once more with the new ones; what a person said and newer looks stay (D-186)'),
  f('F-M12-76', '§14.1', '노래방 영상부터 완료까지 사람이 O를 눌러야 넘어가는 곳이 없다. 박자가 안 맞거나 스캔이 부족한 영상은 건너뛰고 다음 영상을, 남은 영상이 없으면 서버가 새 영상을 찾고, 그래도 없으면 "찾아 줄 곡"에 올린다. 서버가 찾는 동안 켜 둔 작업은 기다렸다가 저절로 이어진다 (D-187)', 'From the karaoke video to "finished" nothing waits for a press of O. A dance out of time or scanned too badly is passed over for the next, then the server searches for another, and what it cannot find is on the list of songs to find. A running work waits for the server and goes on by itself (D-187)'),
  f('F-M12-77', '§14.1', '스캔 화면에 방금 끝난 곡의 결과와 이유, 지금 몇 번째 스캔인지와 그 이유, 다음 곡, 전체 몇 곡째인지 보인다. 멈추면 그 스캔이 저장되지 않았다고 말한다. 여러 곡을 이어 가는 버튼은 "작업 시작" 하나이고, 댄스모션검수에서 한 곡을 스캔해도 끝나면 남은 곡으로 저절로 이어진다 (D-188)', 'While scanning, the screen shows what became of the song before and why, which reading this is and why, the next song and how many there are. A stopped scan is said not to be stored. One button, "Start", goes through all songs, and a scan started in the dance motion review goes on with the others when it ends (D-188)'),
  f('F-M12-78', '§14.1', '스캔한 영상은 모두 점수, 결과, 이유와 함께 안무영상검수에 늘 보이고, 완성된 댄스곡에는 아직 완료되지 않은 것이 보인다. 멈추거나 새로고침해도 남는다. 멈춘 스캔은 같은 화면을 열어 둔 동안 멈춘 자리부터 이어진다. 점수가 모자란 곡은 다른 곡을 먼저 한 뒤 다른 영상으로 다시 한다 (D-189)', 'Every scanned video is on a list in the dance video review with its score, what became of it and why; those not finished are under the finished songs too. The list outlives a stop and a reload. A stopped scan goes on where it was while the page stays open. A song that scored too little waits until the others had their turn (D-189)'),
  f('F-M12-79', '§14.1', '작업 중 영상을 고르는 동안 영상 옆에 무엇을 검사하는지, 항목마다 잰 값(인원, 전신, 크기, 몸 방향과 뒷모습 등), 지금 판정과 이유, 앞에서 본 영상의 판정이 보인다. 누르지 않아도 이어지고, "다음 영상"을 누르면 고르는 중에도 스캔 중에도 바로 다음 영상으로 넘어가며 되돌릴 수 있다. 대부분 뒷모습인 영상은 맨 나중에 쓴다 (D-190)', 'While a video is chosen, the screen beside it shows what is checked, what was measured (people, whole body, size, facing and seen from behind ...), the verdict so far and why, and the verdicts on the videos before. It goes on by itself; "next" passes a video over at once, while choosing or scanning, and can be taken back. A video mostly seen from behind is used last (D-190)'),
  f('F-M12-80', '§14.1', '영상 확인의 두 영상 아래에 지금 재생 위치(0.1초까지), 전체 길이와 재생 막대가 있고, 막대를 옮기면 두 영상이 같이 옮겨진다. 안무 영상이 노래 끝까지인지 1절까지인지를 길이로 추정해 추정이라고 보이고, "끝 15초"로 확인한다. 합격 여부와 검토 상황표 요약이 영상 바로 위에 보인다 (D-190)', 'Under both videos of the check are the place played (to a tenth of a second), the length and a bar; moving it moves both. Whether the dance has the whole song or the first verse is told from its length, said to be an estimate, and "Last 15 s" shows it. The verdict and the check sheet in short are right above the videos (D-190)'),
  f('F-M12-81', '§14.1', '작업하는 화면에서 다른 메뉴를 누르거나 로그아웃하면 작업이 멈춘다고 먼저 묻고, 계속 작업하거나 멈추고 이동할 수 있다. 창을 닫거나 새로고침할 때도 브라우저가 묻는다 (D-190)', 'Leaving a screen that works, by the menu or by signing out, asks first and says that the work stops; closing or reloading the window asks too (D-190)'),
  f('F-M12-82', '§14.1', '안무영상검수의 "작업 시작" 한 번으로 안무 고르기부터 완료까지를 한 창에서 차례로 하고, 할 댄스곡이 없을 때만 노래방 영상 재생 검사를 하며(댄스 스캔이 아니라고 화면에 표시), 하는 동안 화면이 꺼지지 않게 하며, 다른 메뉴는 새 창으로 보면서 작업을 이어 갈 수 있다 (D-191)', 'One press of "Start" does it all in one window, in turn: the dance songs from choosing to finishing, and, only once none is left, the play test of the karaoke videos (said on screen not to be a dance scan); the screen is kept on meanwhile, and another menu can be opened in a window of its own while it goes on (D-191)'),
  f('F-M12-83', '§14.1', '스캔까지 끝나 손님에게 보이는 안무를 영상 확인에서 "댄스모션으로 보냄"을 끄거나 X로 제외하면, 손님 화면에서 빠진다고 먼저 묻는다 (D-192)', 'Taking a finished dance that visitors have back from the motion review, or leaving it out with X, asks first and says that visitors will no longer have it (D-192)'),
  f('F-M12-84', '§14.1', '전체 맵 현황판의 전원 버튼을 켜면 안무 고르기부터 스캔, 검수, 뮤직비디오까지 저절로 하고, 끝난 곡은 포장되어 노래방 영상과 춤이 갖춰지면 제품 창고로, 빠지거나 약한 것이 있으면 이유와 함께 검수 대상 창고로 간다. 뮤직비디오는 없어도 완제품이고 나중에 붙는다. 손님에게 보이는 곡은 그대로 둔다 (D-193, D-245)', 'The power switch of the live board does everything by itself, from choosing the dance to the scan, the check and the music video; a finished song is packed and goes to the product store when its karaoke video and dance are there, or to the review store with the reason when one is missing or weak. It is whole without the music video, which is added later. What visitors have stays as it is (D-193, D-245)'),
  f('F-M12-85', '§14.1', '전원을 켜도 공장 화면(전체 맵)에 머문다. 영상을 읽는 동안은 공장이 한 줄로 줄고 그 아래에 영상이 스캔에 필요한 크기 그대로 나오며, 영상을 찾거나 기다리는 동안에는 공장 전체가 보인다 (D-196)', 'Switched on, it stays on the screen of the factory (site map). While a video is read the factory is one row above it and the video is as large as the scan needs; while videos are looked for or waited for, the whole factory is seen (D-196)'),
  f('F-M12-86', '§14.1', '현황판의 기계를 누르면 그 작업창이 열려 잘 돌아가는지, 지금 하는 곡과 진행, 기다리는 곡, 막힌 곡과 이유가 보인다. 공장이 도는 창에서는 영상 옆에 열려 작업이 멈추지 않는다 (D-197)', 'A machine of the live board opens when pressed: whether it runs as it should, its song and progress, the songs that wait and those that are stuck, with the reason. In the window that works it opens beside the video and the work goes on (D-197)'),
  f('F-M12-87', '§14.1', '공장이 도는 동안에는 관리자 로그인이 12시간에서 끊기지 않고 비밀번호를 넣은 뒤 7일까지 이어진다. 언제 켜졌고 왜 끝났는지 기록에 남는다 (D-198)', 'While the factory works, the sign-in does not end after 12 hours but goes on for up to seven days after the password was typed. When it was started and why it ended is written down (D-198)'),
  f('F-M12-88', '§14.1', '완료된 춤은 저절로 완제품이 된다. 뮤직비디오는 다른 검색이 끝난 뒤 남은 몫으로 찾아 나중에 붙이고(가수·기획사 영상 우선), 짐작한 춤 시작 시간은 두 영상을 끝까지 다시 들어 확정하거나 바로잡으며, 점수에 이미 들어간 짧은 동작 의심만으로는 검수 대상 창고로 가지 않는다 (D-199, D-245)', 'A finished dance becomes a whole set by itself. Its music video is looked for with the searches the other work leaves, and added later (the upload of the singer or label before others); a guessed start of the dance is settled by hearing both videos to the end, and joints read unsurely for a moment, which the score counts already, no longer send it to the review store (D-199, D-245)'),
  f('F-M12-89', '§14.1', '곡마다 다음에 할 일과 맡는 쪽(서버, 노트북, 사람)을 한 곳에서만 정하고, 현황판과 서버와 노트북이 모두 그것을 따른다. 어떤 상태의 곡이든 맡는 쪽이 있다 (D-200)', 'What is next for a song, and who does it (server, laptop, person), is decided in one place only, which the live board, the server and the laptop all go by. Whatever state a song is in, somebody has it (D-200)'),
  f('F-M12-90', '§14.1', '모든 상태의 곡을 끝까지 따라가 완성되거나 사람에게 물을 때까지 멈추거나 맴돌지 않는지 시험하고, 실제 사이트의 곡도 배포 전에 같은 방법으로 따라가 볼 수 있다 (D-200)', 'Songs in every state are followed to their end: finished, or the operator is asked, without standing still or going round in circles. The songs of the live site can be followed the same way before a deployment (D-200)'),
  f('F-M12-91', '§14.1', '곡마다 언제부터 그 일을 기다리는지 적어 두고, 기한을 넘기거나 해 봐도 나아지지 않으면 오류 기록에 남기고 그 영상을 14일 빼 두어 다른 영상으로 넘어간다. 노트북이 꺼져 있던 시간은 세지 않는다 (D-200)', 'It is written down since when each song waits for its step. When that takes too long, or was done in vain, it goes to the error log and the song goes on with another video, without that one for 14 days. The time the laptop was off does not count (D-200)'),
  f('F-M12-92', '§14.1', '하루 검색은 완제품에 가까운 곡부터 쓴다: 춤이 이미 있는 곡, 춤 영상의 흔적이 있는 곡 차례이고, 뮤직비디오는 맨 나중이다. 춤 영상이 하나도 안 나온 곡은 더 찾지 않는다 (D-200, D-245)', 'The searches of a day go first to the songs nearest to a whole set: those that have dances already, then those with a sign of a dance; music videos come last. A song for which not a single dance came up is not searched for further (D-200, D-245)'),
  f('F-M12-93', '§14.1', '노트북이 시작하지 않은 일로는 영상을 빼지 않는다. 노트북이 해 봤거나 두 번 시작하고 결과가 없을 때만 뺀다. 프로그램이 바뀌기 전에 연 작업 창은 전체 맵과 작업 화면에서 새로고침하라고 알린다 (D-201)', 'No video is laid aside for a step the laptop never began with, only when it worked at it, or began twice without a result. A working window opened before the program was changed is told on the site map and on its own screen, to be reloaded (D-201)'),
  f('F-M12-94', '§14.1', '서버가 하루 한 번, 그리고 프로그램이 바뀔 때마다 실제 댄스곡 전부를 끝까지 따라가 보고, 멈출 곡이 있으면 오류 기록에 남긴다. 검색 한도는 어떤 일이 얼마나 썼는지 나누어 보인다 (D-203)', 'Once a day and after each change of the program the server follows every real dance song to its end, and writes those that would get stuck into the error log. The daily searches are shown by the work that spent them (D-203)'),
  f('F-M12-95', '§14.1', '노래방 영상 제목에서 곡과 가수만 읽고, 채널이 뒤에 붙인 말("싱잇 노래방", "여기MR")은 뺀다. 두 가지로 적힌 곡은 한쪽 이름만 맞아도 가수가 함께 맞으면 그 곡의 안무로 본다 (D-206)', 'Only the song and its singer are read from a karaoke title, not what its maker wrote behind them. A song written in two ways is found by either of them when its singer is named too (D-206)'),
  f('F-M12-96', '§14.1', '하루 검색은 목록에서 기다리는 곡에 먼저 쓴다. 등록 채널이 올린 안무의 노래 찾기는 기다리는 곡이 있는 동안 검수 목록에서만 찾고, 검색은 하루가 끝나기 전 2시간에 남은 것으로 한다. 관리자가 붙여 넣은 영상은 바로 찾는다 (D-211)', 'The searches of a day go to the songs waiting on the list first. While any waits, the song of a dance uploaded by a registered channel is looked for in the reviewed lists only, and searched for in the last two hours of the day with what is left. What the operator pasted is searched for at once (D-211)'),
  f('F-M12-97', '§14.1', '재생되지 않는 노래방 영상을 바꿀 때 곡과 가수 이름을 그대로 넣어 찾는다("SOLO", "POP!"도). 자동으로 못 고친 곡은 이름과 모자란 것을 오류 기록에 남긴다 (D-212)', 'A karaoke video in place of one that does not play is searched for by the names of song and singer as they are ("SOLO", "POP!" too). Songs that could not be put right are named in the error log with what each lacks (D-212)'),
  f('F-M12-98', '§14.1', '가려진 팔꿈치와 손목도 약하게 읽고, 저장된 동작이 본 자리와 1초 이상 다른 팔다리에만 "틀림"을 붙인다. 예전 방식으로 스캔한 완성된 춤은 다른 곡이 없을 때 저절로 한 곡씩 다시 스캔한다 (D-214)', 'Hidden elbows and wrists are read too, counting for little; a limb is called wrong only where the stored moves are elsewhere than it was seen for a second or more. Finished dances scanned an earlier way are scanned again by themselves, one at a time when no other song waits (D-214)'),
  f('F-M12-99', '§14.1', '짧게 들어 확실하지 않은 시작 시간은 노래와 영상을 처음부터 끝까지 들어 저절로 정한다. 다음 소절에 잘못 맞춘 춤을 바로잡고, 앞에 이야기가 있는 뮤직비디오는 같은 원곡이 나오는 춤 영상에 견주어 맞추며, 다른 녹음의 뮤직비디오는 뺀다 (D-216)', 'A start that a short stretch leaves in doubt is settled by hearing the song and the video from beginning to end: a dance matched to the next phrase is put right, a music video with a story before the song is matched to the dance, which has the same recording, and a music video of another recording is taken off (D-216)'),
  f('F-M12-100', '§14.1', '목록의 곡에 노트북이 할 일이 없으면 등록 채널에서 노래 길이만큼 추는 1인 안무가 있는 곡을 한 곡씩 저절로 만든다. 목록의 곡이 언제나 먼저이고, 목록에 있거나 뺀 곡은 다시 들이지 않으며, 검색을 쓰지 않는다 (D-217)', 'When the songs of the list leave the laptop nothing to do, songs of registered channels with a solo dance as long as the song are made by themselves, one at a time. The songs of the list always come first, one that is listed or was taken off is not brought in again, and it costs no search (D-217)'),
  f('F-M12-101', '§14.1', '저절로 스캔하는 춤은 한 명이 추는 영상만이다. 여러 명이 추는 영상만 있는 곡은 시간을 맞추거나 스캔하지 않고 서버가 1인 안무를 더 찾는다. 운영자가 직접 고른 여러 명 영상은 한 사람을 따라가 스캔한다 (D-218, D-240)', 'Only dances of one person are scanned by themselves. A song with nothing but dances of several is neither timed nor scanned, and the server looks for a dance of one person. A dance of several that the operator chose is scanned by following one of them (D-218, D-240)'),
  f('F-M12-102', '§14.1', '새 버전이 배포되면 공장을 돌리는 창이 하던 곡을 끝낸 뒤 화면 공유를 유지한 채 스스로 새 버전으로 바꾸고, 누르지 않아도 이어서 일한다 (D-219)', 'After a deployment the window that runs the factory finishes its song, takes up the new version by itself while the tab stays shared, and goes on without a press (D-219)'),
  f('F-M12-103', '§14.1', '예전 방식으로 스캔한 완성된 춤은 새 스캔이 3점 넘게 낮으면 바꾸지 않는다. 점수가 못 미치면 더 느리게 다시 읽어 합친다. 서버도 그렇게 지킨다 (D-220, D-221)', 'A finished dance scanned an earlier way is kept when the new scan scores more than three points less; under that it is read again, slower, and the readings are combined; the server holds to it too (D-220, D-221)'),
  f('F-M12-104', '§14.1', '컴퓨터 여러 대가 함께 일하면 서버가 한 곡을 한 창에만 맡기고, 창이 닫히면 그 곡을 다른 창이 이어받는다 (D-222)', 'With several computers at work the server gives a song to one window only, and frees it when that window is gone (D-222)'),
  f('F-M12-105', '§14.1', '공장 전원 버튼은 누른 컴퓨터만 켜고 끈다. 다른 컴퓨터만 돌고 있으면 이 컴퓨터도 켜고, 화면 공유가 안 되는 태블릿에서는 모두 끈다 (D-223)', 'The power switch turns only this computer on and off; while only another one works it switches this one on too, and a tablet that cannot share its screen switches all of them off (D-223)'),
  f('F-M12-106', '§14.1', '춤이 쌓여도 목록이 느려지지 않는다. 목록에 쓰는 값은 동작 자료와 따로 저장하고 스캔할 때마다 함께 바뀐다 (D-224)', 'Lists stay fast however many dances there are: what they need is stored beside the moves and changes with every scan (D-224)'),
  f('F-M12-107', '§14.1', '몇 명이 추는지는 스캔 전에 화면을 볼 때 한 번, 움직이는 사람을 세어 정한다. 인형, 포스터, 거울에 비친 모습은 세지 않는다. 고르기와 스캔과 채점은 모두 그 수를 쓰고, 어둡거나 너무 작거나 뒷모습인 영상은 그전에 뺀다. 실제 영상 50개의 정답표로 시험한다 (D-225, D-240)', 'How many dance is told once, by the look before the scan, from who moves: dolls, posters and reflections are not counted. The choice, the scan and the score all use that number; a video too dark, too small or seen from behind is left out before. Tested with the answers of 50 real videos (D-225, D-240)'),
  f('F-M12-108', '§14.1', '영상을 넘기면 같은 곡의 다른 영상을 바로 찾고, 노래방 영상이 아니면 같은 곡의 다른 노래방 영상으로 바꾼다. 없으면 링크를 받는다. 저절로 고르는 노래방 영상은 노래방 채널 것만 쓴다 (D-225)', 'A video passed over gives way to another of the same song, looked for at once; so does what is no karaoke video; when there is none a link is asked for, and only karaoke channels are taken without a person looking (D-225)'),
  f('F-M12-109', '§14.1', '"찾아 줄 곡"에 넣은 1인 안무 영상의 채널도 등록한다 (D-225)', 'The channel of a solo dance given for a stuck song is registered too (D-225)'),
  f('F-M12-110', '§14.1', '영상을 써도 되는지는 한 관문이 정하고, 실제로 잘못 들어왔던 영상과 진짜 영상의 정답표로 시험한다: 노래방 영상은 노래방 회사·등록한 채널이거나 사람이 맞다고 한 것, 안무와 뮤직비디오는 본 것만 통과한다 (D-231)', 'One gate says whether a video may be used, tested with real wrong and right videos: a karaoke video from a karaoke company, a registered channel or one a person vouched for; a dance or a music video that was looked at (D-231)'),
  f('F-M12-111', '§14.1', '노래방 영상이 어느 길로 들어와도(자동, 채널, 링크, 인기차트) 관문을 거치고, 통과하지 못한 것은 손님 목록에 나가지 않는다. 링크는 이유를 알리고 사람이 그래도 쓰기를 고를 수 있다 (D-231)', 'Whatever way a karaoke video comes in (by itself, a channel, a link, the chart) it passes the gate, and what does not pass is not offered to visitors; for a link the reason is told and a person may use it all the same (D-231)'),
  f('F-M12-117', '§14.1', '시작 시간은 노래의 처음과 끝이 모두 맞을 때만 확실한 것으로 적는다. 끝부분을 비교하지 못했거나 다른 편곡이면 확실하지 않다 (D-237)', 'A start is sure only when both the beginning and the end of the song are where it says; an end that could not be compared, or another arrangement, is not sure (D-237)'),
  f('F-M12-118', '§14.1', '여러 명 영상에서 따라가던 사람이 다른 사람으로 바뀌었을 수 있으면 기록하고, 그런 춤은 손님에게 내보낼 점수를 받지 못한다 (D-237)', 'In a video of several people it is recorded when the one followed may have become another one, and such a dance does not get the score for visitors (D-237)'),
  f('F-M12-119', '§14.1', '완제품은 확인된 춤만 센다: 한 사람의 춤인지, 시작 시간이 하나로 정해졌는지 모르면 완제품이 아니다. 사람이 확인하지 않은 시작 시간은 사람이 확인한 것으로 여기지 않는다 (D-237)', 'Only checked dances count as finished: when it is not known whether it is one person or which start is right it is not; a start no person checked never counts as checked by a person (D-237)'),
  f('F-M12-52', '§14.1', '댄스모션검수는 한 화면이다: 할 일, 설정(끝난 것은 "완성된 댄스곡" 메뉴, D-158). 설정의 "자동 스캔"을 켜면 스캔 안 한 할 일부터, 이어서 채널·링크로 모은 영상을 차례로 스캔하고, 예전에 스캔한 안무도 같은 목록에 나온다. 읽은 동작은 막대 사람이나 캐릭터로 보고, 자주 안 쓰는 것은 "자세히 보기"와 "고급"에 접는다 (D-154)', 'The dance motion review is one screen: to do and settings (what is done is in "Finished dance songs", D-158). "Automatic scan" in the settings reads what is not scanned there first, then the videos collected from channels and links; dances scanned earlier are on the same lists. The moves are seen as a stick figure or a character, and what is seldom needed is folded (D-154)'),

  // ---- M13 캐릭터 ------------------------------------------------------------------------
  f('F-M13-01', '§15', '얼굴·머리·옷이 서로 다른 캐릭터 스무 명(작업지시서의 다섯 자리, D-166의 다섯, 키·체형·피부색도 다른 D-205의 열)을 고를 수 있다', 'Choose from twenty characters with faces, hair and clothes of their own (the five of the work order, five of D-166 and ten of D-205 who also differ in height, build and skin)'),
  f('F-M13-02', '§15', '외형과 동작 데이터를 분리하고 공통 뼈대·동작 인터페이스를 쓴다', 'Appearance is separate from motion data; a common rig and animation interface'),
  f('F-M13-03', '§15', '선택한 캐릭터는 곡이 바뀌어도 유지되고 설정에서 초기화할 수 있다', 'The chosen character persists across songs and can be reset'),
  f('F-M13-04', '§15', '캐릭터를 불러오지 못하면 기본 캐릭터로 대체한다', 'A character that fails to load is replaced by the basic one'),
  f('F-M13-05', '§15, §20', '3D를 쓸 수 없는 기기에서는 간단한 2D 표시로 대체한다', 'Devices without 3D support get a simple 2D view'),
  f('F-M13-06', '§15', '코치 옆과 뒤에 다른 캐릭터들이 같은 안무를 함께 춘다 (1·2·3·5명 선택, 기본값 휴대폰 1명·PC·TV 3명) (D-108, D-205)', 'Other characters dance the same moves beside and behind the coach (1, 2, 3 or 5 chosen; phones 1, computers and TVs 3 by default) (D-108, D-205)'),
  f('F-M13-07', '§15', '2인 안무 영상에서 익힌 곡은 두 명이 같은 크기로 나란히 춘다. 손님이 고른 인원이 먼저다 (D-205)', 'A song learned from a dance for two is danced by two side by side at the same size; the number the visitor chose comes first (D-205)'),
  f('F-M13-08', '§15, §20', '댄서 둘레의 3D 무대는 기기에 맞는 화질로 그리고, 느리면 가벼운 무대, 무대 없음의 차례로 저절로 낮춘다. 고르지 않으면 지금 화면 그대로이다 (D-215)', 'A 3D stage round the dancer is drawn as finely as the device can, and gives way to a lighter stage and then to none when it is slow; without a choice the view stays as it is (D-215)'),
  f('F-M13-09', '§15', '손님은 댄스 무대를 고른다 (기본 무대, 비 오는 네온 거리, 콘서트장). 함께 추는 캐릭터도 같은 무대에 서고, 무대가 느려서 꺼지면 알린다 (D-215)', 'The visitor chooses the dance stage (plain, rainy neon street, concert hall); the other dancers stand on it too, and a stage taken away for being slow is told (D-215)'),
  f('F-M13-10', '§15, §20', 'TV는 함께 추는 캐릭터를 한 그림에 그린다. 불러오는 동안의 멈춤은 느린 것으로 세지 않고, 느린 기기는 캐릭터를 가볍게 그리며, 그래도 안 되면 2D로 바꾼다. TV의 속도는 기록에 남는다 (D-248)', 'A TV draws all dancers in one picture. Stops while loading do not count as slow, a slow device draws the characters lighter and changes to 2D only when that does not help; the speed of a TV is noted (D-248)'),

  // ---- M14 관리자 ------------------------------------------------------------------------
  f('F-M14-01', '§17', '관리자 화면은 인증이 필요하다 (기본 계정 없음, 반복 실패 시 잠금)', 'The dashboard requires authentication (no default account, lock-out on repeated failures)', 'critical', 'security'),
  f('F-M14-02', '§17', '설정 입력값을 검증한다', 'Setting values are validated'),
  f('F-M14-03', '§17', '설정 변경이 서비스에 반영된다', 'Setting changes take effect in the service'),
  f('F-M14-04', '§17', '설정 변경 이력을 남긴다', 'Setting changes are recorded in a history'),
  f('F-M14-05', '§17', '잘못된 설정은 저장되지 않고, 저장된 값이 손상돼도 기본값으로 동작한다', 'Invalid settings are never stored; a corrupt stored value falls back to defaults', 'critical'),
  f('F-M14-06', '§17', '기본값으로 복원할 수 있다', 'Settings can be restored to defaults'),
  f('F-M14-07', '§1', '관리자 화면을 휴대폰 크기에서도 쓸 수 있다', 'The dashboard is usable on a phone-sized screen'),
  f('F-M14-08', '§1, §17', '기능별 완료 상태와 검수 결과를 관리자 화면에 표시한다', 'Per-feature completion and QA results are shown in the dashboard'),
  f('F-M14-09', '§17', '서비스 상태·API 사용량·배포 버전을 표시한다', 'Service status, API usage and the deployed version are shown'),
  f('F-M14-10', '§17', '검색·발음·가사·안무·캐릭터·광고 설정을 관리자 화면에서 관리한다', 'Search, pronunciation, lyrics, choreography, character and ad settings are managed in the dashboard'),
  f('F-M14-11', '§10, §17', '운영자가 열려 있는 룸을 확인·종료하고 룸 제한 값을 관리한다', 'The operator sees the open rooms, can end one and manages the room limits'),
  f('F-M14-12', '§4, §5.1, §17', '검수 엔진: 운영자가 나라별로 채널을 등록하면 새 영상을 하루 한 번 공식 API로 가져오고, YouTube가 표시한 퍼가기 금지·지역 제한을 나라별로 적용하며, 그 나라의 실제 플레이어(손님 또는 운영자 기기)가 재생한 영상만 검수 완료로 올린다. 삭제·비공개 영상은 빼고, 나라별 국기와 검수 완료·미검수·거부 수를 보여준다', 'Review engine: the operator registers channels per country; new uploads are read once a day through the official API, YouTube\'s embedding and regional restrictions are applied per country, and a video is verified only after a real player in that country (a visitor\'s or the operator\'s device) played it. Removed / private videos are dropped; the dashboard shows each country with its flag and the verified / unverified / refused numbers'),
  f('F-M14-13', '§17', '검수 범위와 속도: 채널마다 최신 5,000곡까지 목록에 올리고, 검수함은 미검수가 없어질 때까지 이어서 진행한다. 하루 최대 곡 수와 곡 사이 간격은 운영자 설정이며 서버가 하루 최대를 지킨다. 플레이어가 화면에 절반 이상 보이지 않으면 기다린다', 'Review scope and pace: up to the newest 5,000 videos per channel are listed and the queue goes on until nothing is unverified. The daily maximum and the pause between videos are operator settings; the server keeps the maximum. The run waits while less than half of the player is on screen'),
  f('F-M14-14', '§4, §17', '검수함은 그 나라 인기차트에 있는 곡을 순위대로 먼저 내놓고, 차트 100곡 중 몇 곡이 검수됐는지 보여 준다', "The review queue offers the songs of the country's popularity chart first, by rank, and shows how many of them are reviewed"),
  f('F-M14-15', '§4, §17', '저절로 도는 일(재생 검사, 인기차트 연결, 안무 작업)은 일반 반주만 쓴다. 멜로디 제거·코러스·키 변경 영상은 손님이 직접 고를 때만 나오고, 일반 반주가 없는 곡은 "일반 반주 못 찾음"으로 표시한다 (D-194)', 'What runs by itself (play test, popularity chart, dance work) uses ordinary backing tracks only. Versions without the melody, with chorus or in another key are for visitors who choose them; a song without an ordinary one is shown as "no ordinary track found" (D-194)'),
  f('F-M14-16', '§1, §17', '공장 현황(도는 기계, 곡 수, 두 창고)을 다른 사이트의 서버가 읽기만 하는 주소가 있다. 이 주소만 여는 별도 열쇠(STATUS_KEY)를 쓰고, 숫자는 현황판과 같으며, 자주 물어도 DB는 드물게 읽는다', 'Another site’s server can read the factory status (machines, songs, both stores) at an address with a key of its own (STATUS_KEY) that opens nothing else; the numbers are those of the live board, and the database is read seldom however often it is asked'),

  // ---- M15 광고 --------------------------------------------------------------------------
  f('F-M15-01', '§18', '관리자가 광고 영역과 자체 홍보 문구를 관리한다', 'The operator manages ad slots and house promotions'),
  f('F-M15-02', '§18', '광고는 플레이어와 조작 버튼을 가리지 않는다', 'Ads never cover the player or the controls', 'security'),
  f('F-M15-03', '§18', '광고 제공자가 없어도 서비스가 정상 동작한다', 'The service works without any ad provider', 'critical'),
  f('F-M15-04', '§18', '외부 광고 제공자는 설정된 경우에만 불러온다', 'An external ad provider is loaded only when configured'),

  // ---- M16 검수 --------------------------------------------------------------------------
  f('F-M16-01', '§19.5', '기능 등록부와 테스트를 연결해 회귀 테스트 범위를 관리한다', 'The feature registry maps features to tests for regression coverage'),
  f('F-M16-02', '§19.6', '검수 결과를 통과·실패·미실행·외부 서비스 설정 필요·실기기 검사 필요로 구분한다', 'Results use the five required states'),
  f('F-M16-03', '§19.7', '실패 시 오류 메시지·재현 방법·첨부·시각·코드 버전을 기록한다', 'Failures record message, reproduction, attachments, time and code version'),
  f('F-M16-04', '§19.8', '주요 기능 실패·보안 문제·필수 설정 누락 시 배포를 차단한다', 'Deployment is blocked on core failures, security problems or missing required settings', 'critical'),
  f('F-M16-05', '§19.9', '실기기 검사 항목을 따로 추적한다', 'Real-device checks are tracked separately'),
  f('F-M16-06', '§19.4', '휴대폰·태블릿·PC·TV 화면 크기에서 화면 검사를 한다', 'Screens are checked at phone, tablet, PC and TV sizes'),

  // ---- M17 사용자 설정 -------------------------------------------------------------------
  f('F-M17-01', '§2', '가입 없이 설정을 브라우저에 저장한다', 'Settings are stored in the browser without an account'),
  f('F-M17-02', '§2', '즐겨찾기', 'Favorites'),
  f('F-M17-03', '§2', '최근 재생·최근 검색', 'Recently played and recent searches'),
  f('F-M17-04', '§15', '설정을 초기화할 수 있다', 'Settings can be reset'),
  f('F-M17-05', '§1', '저장된 데이터가 손상돼도 앱이 정상 동작한다', 'Corrupt saved data never breaks the app'),
  f('F-M17-06', '§20', '설정에서 서버에 남는 정보와 남지 않는 정보, YouTube 공식 API·플레이어 사용을 안내하고 YouTube 서비스 약관·Google 개인정보처리방침으로 연결한다', 'The settings say what the server keeps and does not keep, that the official YouTube API and player are used, and link to the YouTube Terms of Service and the Google Privacy Policy'),

  // ---- M18 오류·성능·보안 ----------------------------------------------------------------
  f('F-M18-01', '§17', '브라우저 오류를 개인정보·비밀값 없이 운영자에게 보고한다', 'Browser errors are reported to the operator without personal data or secrets', 'security'),
  f('F-M18-02', '§1', '앱이 시작되지 못한 경우를 감지해 사용자에게 알리고 기록한다', 'A failed start is detected, shown to the user and recorded'),
  f('F-M18-03', '§1', '서버에 연결할 수 없어도 화면을 띄우고 상태를 알린다', 'The app opens and explains the situation when the server is unreachable'),
  f('F-M18-04', '§20', '보안 헤더(콘텐츠 보안 정책 등)를 적용한다', 'Security headers (content security policy etc.) are applied', 'security'),
  f('F-M18-05', '§20', '요청 횟수를 제한한다', 'Requests are rate limited', 'security'),
  f('F-M18-06', '§20', 'API 입력을 검증한다', 'API input is validated', 'security'),
  f('F-M18-07', '§20', 'API 키와 관리자 비밀번호는 환경변수로만 관리하고 저장소에 넣지 않는다', 'API keys and the admin password come only from the environment, never from the repository', 'critical', 'security'),
  f('F-M18-09', '§1', '검색·가사·댄스 코치 같은 한 영역이 오류를 내거나 불러오지 못하면 그 영역만 안내와 다시 불러오기를 보여 주고, 영상과 예약은 계속된다', 'When one area (search, lyrics, dance coach …) fails or cannot be downloaded, only that area shows a notice with a retry; the video and the reservations go on'),
  f('F-M18-08', '§1', '첫 화면에 필요한 프로그램 용량을 기준 이하로 유지한다', 'The start screen stays within its script size budget'),

  // ---- M19 배포 --------------------------------------------------------------------------
  f('F-M19-01', '§17', '상태 확인·버전 API', 'Health and version endpoints', 'critical'),
  f('F-M19-02', '§17', '사용자·관리자 화면에 버전을 표시한다', 'The version is shown to users and operators'),
  f('F-M19-03', '§1', '없는 주소는 안내 화면(404)으로 처리한다', 'Unknown addresses get a helpful 404 page'),
  f('F-M19-04', '§19.8', '운영 환경에서 필수 설정이 없으면 시작하지 않는다', 'Production refuses to start without required settings', 'critical', 'security'),
  f('F-M19-05', '§20', '데이터베이스 구조 변경을 자동 적용한다', 'Database migrations are applied automatically'),
  f('F-M19-06', '§20', '컨테이너·자동 빌드 구성을 제공한다', 'Container and CI configuration is provided'),
];

/** §19.3 — the twenty user scenarios. Referenced from test titles as `[S01]` … `[S20]`. */
export const SCENARIOS: readonly ScenarioInfo[] = [
  { id: 'S01', title: { ko: '첫 접속', en: 'First visit' } },
  { id: 'S02', title: { ko: '언어 자동 설정', en: 'Automatic language' } },
  { id: 'S03', title: { ko: '노래 검색', en: 'Song search' } },
  { id: 'S04', title: { ko: '검색 결과 표시', en: 'Search results' } },
  { id: 'S05', title: { ko: '예약 추가', en: 'Add a reservation' } },
  { id: 'S06', title: { ko: '예약 순서 변경', en: 'Reorder reservations' } },
  { id: 'S07', title: { ko: '재생 시작', en: 'Start playback' } },
  { id: 'S08', title: { ko: '다음 곡 재생', en: 'Play the next song' } },
  { id: 'S09', title: { ko: '가사 표시 설정', en: 'Lyrics display settings' } },
  { id: 'S10', title: { ko: '발음 가사 전환', en: 'Switch pronunciation lyrics' } },
  { id: 'S11', title: { ko: 'TV 룸 생성', en: 'Create a TV room' } },
  { id: 'S12', title: { ko: 'QR 리모컨 연결', en: 'Connect the QR remote' } },
  { id: 'S13', title: { ko: '여러 사용자 동시 예약', en: 'Concurrent reservations' } },
  { id: 'S14', title: { ko: '스킨 변경', en: 'Change the skin' } },
  { id: 'S15', title: { ko: '댄스 코치 실행', en: 'Run Dance Coach' } },
  { id: 'S16', title: { ko: '원곡 안무 그대로 추기 (난이도 없음)', en: 'Dance the original choreography (no difficulty)' } },
  { id: 'S17', title: { ko: '캐릭터 변경', en: 'Change the character' } },
  { id: 'S18', title: { ko: '관리자 로그인', en: 'Admin sign-in' } },
  { id: 'S19', title: { ko: '관리자 설정 변경', en: 'Change an admin setting' } },
  { id: 'S20', title: { ko: '오류 발생 후 복구', en: 'Recover after an error' } },
];

function x(id: string, module: ModuleId, ko: string, en: string, requiresKo: string, requiresEn: string): ExternalCheckInfo {
  return { id, module, title: { ko, en }, requires: { ko: requiresKo, en: requiresEn } };
}

/**
 * Things that cannot be verified without an external account, contract or paid service (§1 rule 4).
 * They stay "외부 서비스 설정 필요" until a live test tagged with the id passes.
 */
export const EXTERNAL_CHECKS: readonly ExternalCheckInfo[] = [
  x('X-M02-01', 'M02', '실제 YouTube Data API로 검색 결과를 받아온다', 'Real YouTube Data API search returns results', 'YouTube Data API v3 키 (Google Cloud 계정)', 'YouTube Data API v3 key (Google Cloud account)'),
  x('X-M02-02', 'M02', '실제 서비스 규모에 맞는 YouTube API 할당량 확보', 'YouTube API quota sized for real traffic', 'Google에 할당량 증설 신청 (기본 하루 10,000단위 ≈ 새 검색 약 50~100회)', 'Quota extension request to Google (default 10,000 units/day ≈ 50–100 new searches)'),
  x('X-M05-01', 'M05', '상용 곡 가사 제공', 'Lyrics for commercial songs', '가사 사용 권한 계약 (정식 가사 제공 업체)', 'A lyrics licensing contract (licensed lyrics provider)'),
  x('X-M09-01', 'M09', '서로 다른 통신망 사이의 마이크 연결', 'Microphone connections across different networks', 'TURN 중계 서버 (유료 또는 자체 운영)', 'A TURN relay server (paid or self-hosted)'),
  x('X-M12-01', 'M12', '실제 곡의 안무 데이터 제공', 'Choreography data for real songs', '안무 사용 권한 확보 또는 자체 제작 데이터', 'Choreography rights or self-produced data'),
  x('X-M15-01', 'M15', '외부 광고 노출', 'External ad delivery', '광고 제공자 계정과 승인', 'An ad provider account and approval'),
  x('X-M19-01', 'M19', '실제 운영 서버 배포', 'Production deployment', '호스팅 계정·도메인·HTTPS 인증서', 'Hosting account, domain and HTTPS certificate'),
];

function d(id: string, module: ModuleId, device: DeviceCheckInfo['device'], ko: [string, string, string], en: [string, string, string]): DeviceCheckInfo {
  return { id, module, device, title: { ko: ko[0], en: en[0] }, steps: { ko: ko[1], en: en[1] }, expected: { ko: ko[2], en: en[2] } };
}

/**
 * Checks only a person with real hardware can do (§19.9). They stay "실기기 검사 필요" until a
 * sign-off is recorded in tests/device-checklists/results.json.
 */
export const DEVICE_CHECKS: readonly DeviceCheckInfo[] = [
  d('D-M03-01', 'M03', 'phone', ['휴대폰에서 실제 YouTube 영상 재생', '휴대폰 브라우저에서 곡을 검색해 "지금 재생"을 누른다', '영상과 소리가 재생되고 끝나면 다음 곡으로 넘어간다'], ['Real YouTube playback on a phone', 'Search a song in a phone browser and press "Play now"', 'Video and sound play; the next song starts when it ends']),
  d('D-M03-02', 'M03', 'phone', ['자동 재생 차단 동작 (iOS Safari, Android Chrome)', '새 탭에서 처음 접속해 예약곡을 재생한다', '자동 재생이 막히면 재생 버튼이 보이고 누르면 재생된다'], ['Autoplay blocking (iOS Safari, Android Chrome)', 'Open a fresh tab and start a reserved song', 'If autoplay is blocked a play button appears and works']),
  d('D-M03-03', 'M03', 'any', ['지역 제한·임베드 금지 영상 처리', '재생이 제한된 영상을 링크로 추가해 재생한다', '안내 문구가 나오고 다음 곡으로 넘어간다'], ['Region-restricted / embed-blocked videos', 'Add a restricted video by link and play it', 'A notice appears and the next song starts']),
  d('D-M03-04', 'M03', 'phone', ['작은 휴대폰에서 영상 고정과 안내 버튼', '화면이 작은 휴대폰으로 곡을 재생한 채 검색 결과를 아래로 스크롤하고, 재생할 수 없는 영상도 하나 재생해 본다', '영상이 위에 계속 보이고, 안내문의 버튼과 하단 메뉴를 모두 누를 수 있다'], ['Pinned video and notice buttons on a small phone', 'On a small phone, play a song, scroll the search results, and also play a video that cannot be played', 'The video stays visible on top; the notice buttons and the bottom menu can all be pressed']),
  d('D-M03-05', 'M03', 'any', ['재생이 막힌 실제 영상의 표시와 대체 영상', 'PC와 휴대폰에서 노래방 회사 공식 채널의 영상(예: TJ노래방)을 검색해 "재생이 막혔을 수 있음" 표시와 재생 버튼이 함께 보이는지 확인하고 재생해 본다. 이어서 같은 노래를 다시 검색한다', '처음에는 "재생이 막혔을 수 있음"으로 목록 아래쪽에 있고, 재생이 거부되면 재생 가능한 다른 영상이 바로 나와 한 번 눌러 바꿀 수 있으며, 다시 검색하면 그 영상은 "이 사이트에서 재생 불가"와 "YouTube에서 열기"만 보인다. 재생에 성공한 영상은 표시가 사라진다'], ['Marking of really blocked videos and the alternatives', 'On a PC and a phone search a video of an official karaoke-company channel, check that it is marked "may not play here" and still has a play button, and play it; then search the same song again', 'At first the video is marked "may not play here" near the end of the list; when playback is refused other playable videos appear at once and one tap switches; after a new search that video shows "cannot be played on this site" and only "Open on YouTube". A video that played loses the mark']),
  d('D-M03-06', 'M03', 'phone', ['YouTube에서 부른 뒤 돌아와 다음 곡 이어 부르기', '휴대폰에서 재생이 막힌 영상(예: 한국에서 TJ노래방 영상)을 재생하고 다른 곡을 한 곡 예약한다. "YouTube에서 열기"를 눌러 YouTube 앱(또는 새 탭)에서 노래를 끝까지 부른 뒤 이 화면으로 돌아온다', 'YouTube로 넘어가 있는 동안에는 이 화면에서 소리가 나지 않고, 돌아오면 "YouTube에서 재생 중"과 남은 시간이 보이며, 예상 시간이 지났으면 예약한 다음 곡이 바로 재생된다(자동 재생이 막히면 재생 버튼이 보인다). 일찍 돌아왔을 때는 "다 불렀어요 · 다음 곡"으로 넘길 수 있다'], ['Sing on YouTube, come back, go on with the next song', 'On a phone play a video that is refused here and reserve another song. Tap "Open on YouTube", sing the song to its end in the YouTube app (or new tab), then come back to this page', 'Nothing sounds on this page while YouTube is in front; back here "Playing on YouTube" and the time left are shown, and once the estimate has run out the next reserved song plays at once (or a play button shows when autoplay is blocked). Coming back early, "Done · next song" moves on']),
  d('D-M04-01', 'M04', 'phone', ['새로 고침 후 이어 부르기', '휴대폰에서 곡을 재생하고 두 곡을 예약한 뒤, 재생 도중에 페이지를 새로 고친다', '예약 목록이 그대로이고 같은 곡이 비슷한 위치부터 이어진다 (자동 재생이 막히면 재생 버튼이 보인다)'], ['Continue after a reload', 'On a phone, play a song, reserve two more, then reload the page during playback', 'The queue is unchanged and the same song continues near the same position (a play button appears if autoplay is blocked)']),
  d('D-M05-01', 'M05', 'phone', ['실제 재생에 맞춘 가사 싱크', '시간 정보가 있는 가사가 등록된 곡을 휴대폰에서 실제로 재생하고, 가사 탭에서 싱크 보정 버튼(빠르게 / 느리게)을 눌러 본다', '지금 부르는 줄이 노래와 함께 넘어가고, 보정한 값이 그 영상을 다시 재생해도 남아 있다'], ['Lyrics sync against real playback', 'Play a song with timed lyrics on a phone and use the sync buttons (earlier / later) in the lyrics tab', 'The marked line follows the song, and the correction is still there when the video is played again']),
  d('D-M06-01', 'M06', 'any', ['실제 기기 글꼴로 발음 가사 표시', '휴대폰과 TV에서 일본어 곡(후리가나), 중국어 곡(병음 성조 부호), 한국어 곡의 가타카나 발음을 차례로 띄운다', '글자가 네모(□)로 깨지지 않고, 후리가나와 발음 줄이 겹치지 않으며 읽을 수 있는 크기다'], ['Pronunciation lyrics in the fonts of real devices', 'On a phone and a TV show a Japanese song (furigana), a Chinese song (pinyin tone marks) and the katakana pronunciation of a Korean song', 'No missing-glyph boxes, furigana and the pronunciation line do not overlap, and the text is large enough to read']),
  d('D-M07-01', 'M07', 'smart-tv', ['스마트TV 브라우저에서 TV 모드 표시', '삼성·LG TV 브라우저로 TV 주소를 연다', '화면이 잘리지 않고 글자가 읽히며 QR코드가 보인다'], ['TV mode in a smart-TV browser', 'Open the TV address in a Samsung / LG TV browser', 'Nothing is clipped, text is readable, the QR code is visible']),
  d('D-M07-02', 'M07', 'smart-tv', ['TV 리모컨 방향키 조작', 'TV 리모컨 방향키와 확인 버튼으로 메뉴를 이동한다', '포커스가 분명히 보이고 모든 버튼에 도달할 수 있다'], ['TV remote arrow keys', 'Move through the menus with the remote arrows and OK', 'Focus is clearly visible and every button is reachable']),
  d('D-M07-03', 'M07', 'phone', ['휴대폰 카메라로 QR 접속', 'TV의 QR코드를 휴대폰 카메라로 찍는다', '리모컨 화면이 열리고 예약이 TV에 바로 반영된다'], ['Join by scanning the QR code', 'Scan the TV QR code with a phone camera', 'The remote opens and reservations appear on the TV immediately']),
  d('D-M07-04', 'M07', 'smart-tv', ['HDMI·화면 미러링 연결', '휴대폰·PC를 HDMI나 미러링으로 TV에 연결해 사용한다', '영상과 가사가 TV에 정상 표시된다'], ['HDMI / screen mirroring', 'Connect a phone or PC to the TV by HDMI or mirroring', 'Video and lyrics display correctly on the TV']),
  d('D-M07-05', 'M07', 'smart-tv', ['TV에서 확인 버튼으로 시작해 소리와 함께 재생', 'TV 브라우저로 TV 주소를 열고 확인 버튼으로 시작한 뒤, 휴대폰으로 노래를 두 곡 예약한다. 리모컨의 재생/일시정지 키와 화면의 "전체 화면" 버튼도 눌러 본다', '첫 곡이 소리와 함께 스스로 재생되고(막히면 재생 버튼이 보이고 확인으로 재생된다 — 이때 영상 전체와 재생 버튼이 화면 안에 보이고 화면이 위로 밀리지 않는다), 곡이 끝나면 다음 곡으로 넘어가며, 전체 화면이 켜지고 꺼진다'], ['Start with OK on a TV and play with sound', 'Open the TV address in a TV browser, start with the OK button, then reserve two songs from a phone. Also press the play / pause key of the remote and the "Full screen" button', 'The first song starts by itself with sound (if blocked, a play button appears and OK starts it — the whole video and the button stay on screen and the screen does not slide up), the next song follows when it ends, and full screen turns on and off']),
  d('D-M08-01', 'M08', 'phone', ['여러 대의 휴대폰 동시 참여', '휴대폰 3대 이상으로 같은 룸에 들어가 동시에 예약한다', '모든 화면의 대기열 순서가 같다'], ['Several phones at once', 'Join one room with three or more phones and reserve simultaneously', 'Every screen shows the same queue order']),
  d('D-M08-02', 'M08', 'phone', ['휴대폰 화면이 꺼졌다 켜진 뒤 다시 연결', '리모컨으로 참여한 휴대폰의 화면을 1분 넘게 껐다 켜고, 와이파이도 껐다 켜 본다', '몇 초 안에 스스로 다시 연결되어 현재 예약 목록이 보이고, 참가자 목록에 같은 사람이 둘로 늘지 않는다'], ['Reconnect after the phone slept', 'Turn the screen of a phone that joined as a remote off for more than a minute and on again; also switch Wi-Fi off and on', 'It reconnects by itself within seconds, shows the current queue, and the member list does not show the same person twice']),
  d('D-M09-01', 'M09', 'phone', ['휴대폰 마이크 실제 지연 시간', '휴대폰 마이크를 켜고 TV 쪽 스피커로 소리를 듣는다', '지연 시간이 표시되고, 크면 경고가 나온다'], ['Real microphone latency', 'Turn on the phone microphone and listen on the TV speakers', 'Latency is shown; a warning appears when it is high']),
  d('D-M09-02', 'M09', 'phone', ['하울링 발생 여부', '마이크를 스피커 가까이 가져간다', '하울링 주의 안내가 보이고 음량을 줄이면 멈춘다'], ['Feedback (howling)', 'Bring the microphone close to the speakers', 'The warning is visible and lowering the volume stops it']),
  d('D-M09-03', 'M09', 'phone', ['에코와 목소리 효과의 소리와 지연', '휴대폰 두 대에서 서로 다른 에코와 목소리를 고르고 TV로 듣는다. 마이크 테스트도 해 본다', '각자 정한 소리로 나오고, 에코만 쓰면 목소리가 더 늦어지지 않는다'], ['Sound and delay of echo and voice tones', 'Choose different echo and voice on two phones and listen on the TV; try the microphone test', 'Each phone sounds as it was set, and echo alone does not delay the voice']),
  d('D-M09-04', 'M09', 'phone', ['실제 방에서 노래 점수', 'TV로 노래방 영상을 틀고 휴대폰에서 "점수만 재기"를 누르고 한 곡을 부른다. 아무도 부르지 않고 한 곡을 더 튼다', '부른 곡은 점수와 연출이 끊기지 않고 나오고, 부르지 않은 곡은 점수가 나오지 않는다'], ['Singing score in a real room', 'Play a sing-along video on the TV, press "Score only" on the phone and sing one song; then let one song play with nobody singing', 'The sung song gets a score and a smooth show; the other gets no score']),
  d('D-M10-01', 'M10', 'car', ['차량 블루투스로 소리 출력', '휴대폰을 차량 블루투스에 연결하고 차량 모드로 재생한다', '차량 스피커로 소리가 나온다 (기기 설정에 따름)'], ['Sound through car Bluetooth', 'Pair the phone with the car and play in car mode', 'Sound comes from the car speakers (depends on the device settings)']),
  d('D-M10-02', 'M10', 'phone', ['잠금 화면·백그라운드 재생 제한', '재생 중 화면을 잠그거나 다른 앱으로 전환한다', '안내한 대로 재생이 멈출 수 있고, 돌아오면 계속 사용할 수 있다'], ['Lock screen / background limits', 'Lock the screen or switch apps while playing', 'Playback may stop as disclosed and resumes on return']),
  d('D-M12-01', 'M12', 'phone', ['카메라 동작 분석 (실제 카메라)', '카메라 사용에 동의하고 동작을 따라 한다', '점수가 표시되고 영상이 서버로 전송되지 않는다'], ['Camera motion analysis (real camera)', 'Consent to the camera and follow the moves', 'A score is shown and no video leaves the device']),
  d('D-M12-02', 'M12', 'phone', ['카메라 점수: 빠른·느린 휴대폰 비교 (D-136)', '새 휴대폰과 몇 년 된 휴대폰에서 같은 곡을 같은 사람이 카메라를 켜고 따라 춘다. 유선·내장 스피커와 블루투스로 각각 해 본다', '두 휴대폰 모두 노래가 끝나면 바로 점수가 나오고 점수 차이가 작다. 느린 휴대폰에서도 노래 영상이 끊기지 않는다. 블루투스에서는 박자가 늦음 쪽으로 나올 수 있다'], ['Camera score: fast and slow phones (D-136)', 'The same person dances the same song with the camera on a new phone and on one a few years old, with wired/built-in sound and with Bluetooth', 'Both phones show the score as the song ends and the scores are close. The song video does not stutter on the slow phone. With Bluetooth the timing may read late']),
  d('D-M13-01', 'M13', 'phone', ['저사양 휴대폰에서 3D 캐릭터 성능', '보급형 휴대폰에서 댄스 코치를 실행한다', '캐릭터가 끊기지 않거나 2D 표시로 자동 전환된다'], ['3D character performance on a low-end phone', 'Run Dance Coach on an entry-level phone', 'The character animates smoothly or switches to the 2D view']),
  d('D-M13-02', 'M13', 'smart-tv', ['TV에서 3D 캐릭터', 'TV 인터넷에서 /tv를 열고 노래를 튼 뒤 댄스 코치를 1분 켜 둔다', '막대 인형이 아니라 애니풍 캐릭터가 춤추고, 기록에 DANCE_SPEED가 남는다'], ['3D characters on a TV', 'Open /tv in the browser of the TV, play a song and leave Dance Coach on for a minute', 'The drawn characters dance, not the simple figures, and the log has a DANCE_SPEED line']),
  d('D-M01-01', 'M01', 'phone', ['번역 문구와 오른쪽→왼쪽 화면 (원어민 확인)', '영어·한국어 외의 언어, 특히 아랍어·히브리어로 바꾸고 그 언어 사용자가 검색·예약·재생·설정 화면을 읽어 본다', '문구가 자연스럽고 오역이 없으며, 글자가 깨지거나 잘리지 않고 좌우 배치가 어색하지 않다'], ['Translations and right-to-left screens (native reader)', 'Switch to a language other than English or Korean, especially Arabic or Hebrew, and have a native reader go through search, queue, playback and settings', 'The wording reads naturally with no mistranslation; no broken or clipped glyphs; the mirrored layout feels right']),
  d('D-M19-01', 'M19', 'pc', ['Windows PC에서 설치·빌드·실행', 'Windows에서 pnpm install → pnpm build → pnpm start를 차례로 실행하고 http://localhost:4000/api/health 를 연다', '빌드가 끝까지 진행되고, 서버 창에 "[ready] Noraebang server is running"이 나오며, 상태 확인 주소가 {"ok":true…} 글자로 답한다'], ['Install, build and run on a Windows PC', 'On Windows run pnpm install → pnpm build → pnpm start, then open http://localhost:4000/api/health', 'The build finishes, the server window prints "[ready] Karaoke server is running", and the health address answers with {"ok":true…}']),
  d('D-M02-01', 'M02', 'phone', ['휴대폰 키보드로 검색어 자동완성', '휴대폰에서 한글 키보드로 노래 제목의 앞 두세 글자 또는 초성만 입력한다', '입력창 아래에 추천 검색어가 나오고, 하나를 누르면 바로 검색된다. 추천 목록이 키보드나 영상에 가려 누를 수 없는 일이 없다'], ['Search suggestions with a phone keyboard', 'On a phone type the first two or three letters (or only the Hangul initials) of a song title', 'Suggestions appear under the box and tapping one searches at once; the list is never hidden behind the keyboard or the video']),
  d('D-M11-01', 'M11', 'tablet', ['태블릿 가로·세로 화면', '태블릿을 돌려 가며 주요 화면을 확인한다', '화면이 잘리거나 겹치지 않는다'], ['Tablet portrait / landscape', 'Rotate a tablet through the main screens', 'Nothing is clipped or overlapping']),
];

export function getModule(id: ModuleId): ModuleInfo | undefined {
  return MODULES.find((m) => m.id === id);
}

/** Every id a test title may reference. */
export function knownItemIds(): Set<string> {
  return new Set<string>([...FEATURES.map((i) => i.id), ...SCENARIOS.map((i) => i.id), ...EXTERNAL_CHECKS.map((i) => i.id), ...DEVICE_CHECKS.map((i) => i.id)]);
}
