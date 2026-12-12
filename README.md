# 글로벌 스마트 노래방 플랫폼

무료, 가입 없음, 전 세계 언어, 모바일 우선. 브라우저로 접속해 YouTube 공식 플레이어로 노래방 영상을 재생하고,
휴대폰을 리모컨으로 쓰며, 다른 나라 노래의 가사를 내 문자로 읽는 것을 목표로 하는 웹앱입니다.

> **현재 단계: 1단계(기반 구축) 완료, 2단계 진행 전.**
> 아직 노래 검색·재생·예약 기능은 없습니다. 무엇이 되고 무엇이 안 되는지는 아래 문서에 그대로 적혀 있습니다.
> 완료 여부는 사람이 적은 말이 아니라 **실제로 실행된 테스트 결과**로 판정합니다.

## 지금 되는 것

- 언어 자동 선택(브라우저 언어 우선, 영어·한국어), 언어·검색 국가 직접 변경
- 스킨 4종(프리미엄 다크, 네온 클럽, 미니멀 라이트, 럭셔리 골드)과 글자 크기 등 화면 설정, 다시 접속해도 유지
- 휴대폰·태블릿·PC·TV 크기별 화면 구성과 자동 화면 검사
- 관리자 화면(비밀번호 로그인): 기능 켜기/끄기, 스킨 관리, 오류 기록, API 사용량, 서비스 상태, 검수 결과, 변경 이력, 기본값 복원
- 자동 검수 시스템: 기능 등록부 ↔ 테스트 연결, 5가지 판정, 배포 차단 검사

## 빠른 시작

```bash
pnpm install
cp .env.example .env     # ADMIN_PASSWORD(12자 이상) 등을 채웁니다. .env는 커밋 금지
pnpm dev                 # 사용자 화면 http://localhost:3000 · 관리자 http://localhost:3100/admin/
```

운영 방식으로 실행:

```bash
pnpm build
NODE_ENV=production pnpm start    # http://localhost:4000 (관리자: /admin/)
```

자세한 설정은 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)를 보세요.

## 검수

```bash
pnpm qa          # 타입 검사 → 코드 규칙 → 단위·통합 테스트 → 운영용 빌드 → 브라우저 테스트 → 보고서 생성
pnpm qa:gate     # 배포 가능 여부 (핵심·보안 기능이 하나라도 검증되지 않으면 차단)
```

| 명령 | 내용 |
| --- | --- |
| `pnpm test` | 단위·통합 테스트 (Vitest) |
| `pnpm test:e2e` | 브라우저 테스트 (Playwright, 먼저 `pnpm build` 필요) |
| `pnpm typecheck` / `pnpm lint` | 타입 검사 / 코드 규칙 검사 |
| `pnpm qa:docs` | 기능 목록·실기기 검사 문서만 다시 생성 |
| `pnpm admin:hash` | 관리자 비밀번호 해시 만들기 |

판정은 다섯 가지입니다: **통과 / 실패 / 미실행 / 외부 서비스 설정 필요 / 실기기 검사 필요**.
테스트가 없는 기능은 "미실행"으로 남고, 화면 기능은 브라우저 테스트가 통과해야 "통과"가 됩니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [docs/PROGRESS.md](docs/PROGRESS.md) | 단계별 진행 현황 |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | 최근 검수 결과 (자동 생성) |
| [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) | 기능 목록과 번호 (자동 생성) |
| [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) | 알려진 문제와 미완료 항목 |
| [docs/DEVICE_TESTS.md](docs/DEVICE_TESTS.md) | 실제 기기로 확인해야 하는 항목 (자동 생성) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 전체 구조와 모듈별 구현 계획 |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 결정 기록 |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | 실행·배포 안내 |

## 폴더 구조

```
apps/      web(사용자 화면) · admin(관리자 화면) · server(API·실시간 통신·화면 제공)
packages/  모듈별 패키지 (@gk/search, @gk/queue, @gk/lyrics, @gk/pronunciation, …)
tests/     unit · integration · e2e · visual · device-checklists
docs/      문서
scripts/   빌드·검수 스크립트
```

## 지키는 원칙

- YouTube는 공식 API와 공식 플레이어만 사용합니다. 영상·음원을 추출하거나 내려받지 않고, 광고 차단·지역 제한 우회·플레이어 요소 숨김을 하지 않습니다.
- 가사는 사용 권한이 확인된 데이터만 표시합니다.
- 검색 키워드에 쓰는 노래방 브랜드명은 검색어일 뿐이며, 해당 회사와 제휴하거나 DB를 연결한 것이 아닙니다.
- API 키와 비밀번호는 환경변수로만 관리하며 저장소에 넣지 않습니다.
- 카메라·마이크는 이용자가 직접 켠 경우에만 사용하고, 영상을 서버에 저장하지 않습니다.
