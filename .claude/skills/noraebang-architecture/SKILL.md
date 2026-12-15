---
name: noraebang-architecture
description: 노래방 모노레포의 구조 규칙 (apps/web·admin·server, packages/@gk/*, Next.js 정적 내보내기, zustand 상태, 서버·브라우저 경계, 설정 스키마). 새 기능·파일 위치·패키지 의존·상태 관리·API를 설계하거나 리팩터링할 때 사용. vercel-react-best-practices보다 우선한다.
---

# 노래방 구조 규칙

자세한 설계는 `docs/ARCHITECTURE.md`, 결정 이유는 `docs/DECISIONS.md`.

## 전체 모양

- `apps/web` 사용자 화면: Next.js 16 **정적 내보내기**, React 19, Tailwind, zustand.
  `apps/web/AGENTS.md` 경고대로 이 Next.js는 학습 데이터와 다를 수 있으니 `node_modules/next/dist/docs/`를 먼저 확인합니다.
- `apps/admin` 관리자 화면: 정적 내보내기, `/admin/` 아래 해시 경로(`/admin/#/review`).
- `apps/server` Fastify 서버 하나가 API(`/api/*`), WebSocket(`/ws`), 두 화면의 정적 파일을 모두 제공합니다. DB는 PostgreSQL(없으면 PGlite).
- `packages/*` 모듈별 패키지 `@gk/*` (search, queue, rooms, lyrics, themes, ui, i18n, settings, youtube-player 등).

## 지켜야 할 경계

- 정적 내보내기이므로 Server Components 데이터 패칭, Server Actions, Route Handlers, `next/headers` 등 **서버 기능을 쓰지 않습니다**. 데이터는 `apps/server` API로 가져옵니다.
- 외부 API 키(YouTube 등)는 **서버에서만** 씁니다. 브라우저 코드에 키·비밀번호가 들어가면 안 됩니다 (환경변수로만 받음).
- 브라우저에서 쓰는 패키지 코드는 Node 전용 모듈을 불러오지 않는 하위 경로를 씁니다 (예: `@gk/search/api`, `@gk/search/versions`).
- 공통 타입·검증은 `packages/shared-types` (zod 스키마). API 응답은 브라우저에서 스키마로 검사합니다.
- 운영 설정은 `packages/settings/src/schemas/*`에 zod 스키마로 정의하고 관리자 화면에서 바꿉니다. 값을 코드에 고정하지 않습니다.
- DB 변경은 `apps/server/src/db/migrations.ts`의 번호 붙은 마이그레이션(예: `010_review_versions`)을 새로 추가해서만 합니다. 기존 마이그레이션은 고치지 않습니다.

## 화면 코드 배치 (apps/web/src)

- `app/` 경로(페이지 껍데기만), `features/<기능>/` 기능 화면, `components/` 여러 기능이 함께 쓰는 화면 조각(노래 카드 `SongCard`, 홍보 칸 `AdSlot`), `shell/` 공통 틀(화면 크기 조건·높이 `shell/layout.ts`), `state/` zustand 저장소, `i18n/`, `lib/` 도우미.
- 기능끼리 서로 불러오지 않습니다. 함께 쓰는 것은 `components/`·`lib/`·`state/`·`packages/*`에 둡니다. 예외는 기능을 모아 만든 화면 `stage`·`tv`·`car`·`room`뿐입니다 (`tests/unit/feature-boundaries.test.ts`가 검사).
- 플레이어 오류 중 "이 영상 자체를 여기서 틀 수 없음"의 목록은 `@gk/youtube-player`의 `isVideoRefused` 하나만 씁니다. 관리자 재생 테스트(`playtest.ts`)는 목적이 달라 따로 판정합니다(재생 실패·알 수 없는 오류도 '거부'로 셈).
- 공통 컴포넌트는 `@gk/ui`, 색·모양은 `@gk/themes` (`noraebang-design-system` 참고).

## 바꿀 때의 원칙

- 정상 동작하는 기능은 임의로 바꾸지 않습니다. 바꿔야 하면 원인과 범위를 먼저 설명하고 동의를 받습니다.
- 구현하지 않은 기능을 완료로 표시하지 않습니다.
- Render 배포 설정(`render.yaml`, 환경변수)은 사용자 승인 없이 바꾸지 않습니다.
- 새 요구사항은 `packages/quality-check/src/registry.ts`에 등록하고 테스트에 태그를 붙입니다 (`noraebang-quality-gate` 참고).
