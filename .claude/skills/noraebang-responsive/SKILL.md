---
name: noraebang-responsive
description: 노래방 프로젝트의 휴대폰·태블릿·PC·TV·차량 화면 반응형 규칙. 레이아웃, 화면 크기 분기, TV 리모컨 이동, 차량 모드를 만들거나 바꿀 때 사용. 일반 반응형·디자인 스킬보다 우선한다.
---

# 노래방 반응형 규칙

## 화면 구분 (Tailwind)

- 기본(접두사 없음) = **휴대폰 우선**. 360px 폭에서도 가로 스크롤이 생기면 안 됩니다.
- `xs` 400px → `md` 768px(태블릿) → `lg` 1024px(PC 여러 칸) → `xl` 1280px(넓은 화면).
  설정: `apps/web/tailwind.config.cjs` (`xs`만 추가, 나머지는 Tailwind 기본값).
- **CSS와 코드의 화면 크기 조건은 한곳에만 둡니다**: `apps/web/src/shell/layout-media.json`.
  - CSS는 이름으로 씁니다: `@media (--gk-phone)`, `@media (--gk-tablet-up) and (--gk-tall)`. 빌드 때 `apps/web/postcss-layout-media.cjs`가 실제 조건으로 바꾸고, 없는 이름이면 빌드가 멈춥니다.
  - 코드는 `matchesLayout('phone')`(`apps/web/src/shell/layout.ts`)로 묻습니다. `window.matchMedia('(max-width: …)')`를 직접 쓰지 않습니다.
  - CSS에 `(max-width: 767px)` 같은 숫자를 직접 쓰면 `tests/unit/layout-media.test.ts`가 실패합니다. 새 조건이 필요하면 목록에 이름을 추가합니다.
  - Tailwind 설정에 이 조건들을 넣지 않습니다(최소·최대 폭이 섞이면 기존 `xs:`/`md:` 순서가 바뀌어 화면이 달라짐). 클래스 안에 `[@media(min-height:…)]:` 같은 조건을 직접 쓰지도 않습니다(테스트가 검사).
  - 남겨 둔 예외: 머리글·TV의 서비스 이름을 아주 좁은 화면에서 숨기는 `max-[479px]`·`max-[359px]`(글자 숨김만), 관리자와 함께 쓰는 `packages/ui/styles/globals.css`의 TV 글자 크기(1279px).
  - `next dev` 중에 `layout-media.json`을 바꾸면 개발 서버를 다시 시작합니다.
- 다른 부분이 비켜 줘야 하는 높이(하단 탭, 영상, 상태 줄, 영상 아래 안내)는 `usePublishedHeight(ref, LAYOUT_HEIGHTS.…)`로 `<html>`에 올립니다(`shell/layout.ts`). 높이를 재는 코드를 따로 만들지 않습니다.
- 영상 틀 크기 규칙(16:9, 최소 200×200)은 `features/player/player.css`에 있습니다. 화면마다 `--gk-video-max`만 바꿉니다.
- 호버 효과는 `future.hoverOnlyWhenSupported`가 켜져 있으므로 터치 기기에서 붙지 않습니다.
- `Button size="sm"`은 마우스 화면에서만 36px이고, 터치 화면(`pointer: coarse`)에서는 44px로 커집니다.
- 하단 탭 라벨은 말줄임(…) 없이 두 줄까지 줄바꿈합니다 (`.gk-nav-label`).

## 점검 폭

휴대폰 360 / 392 / 412, 태블릿 768, PC 1280·1440, TV 1920×1080.
가로 넘침(`scrollWidth > clientWidth`), 잘린 글자, 겹친 버튼이 없어야 합니다.
17개 언어의 가로 넘침·방향(RTL) 검사는 `tests/e2e/locales.spec.ts`에 있습니다.

## 화면별 경로

- `/[locale]` 기본 화면 (휴대폰·PC)
- `/[locale]/tv` TV 화면 (`apps/web/src/features/tv`): 리모컨 방향키 이동은 `@gk/ui`의 `useSpatialNavigation`/`pickSpatialTarget`.
  모든 조작 요소는 포커스를 받을 수 있어야 하고, 포커스 테두리는 멀리서도 보이게 크게 둡니다 (권장: 글자 24px 이상).
- `/[locale]/remote` 휴대폰 리모컨, `/[locale]/car` 차량 모드 (운전 중에는 영상 대신 소리 위주, 큰 버튼).

## 플레이어 배치

- YouTube 플레이어는 최소 200×200px, 화면에 절반 넘게 보이게 둡니다. 알림·시트·하단 탭이 플레이어를 덮지 않게 합니다.
- 휴대폰에서 하단 탭과 겹치지 않게 합니다. 노치·홈 표시줄 안전 영역은 이미 씁니다:
  `packages/ui/styles/globals.css`의 `--gk-safe-top`/`--gk-safe-bottom`, `pt-safe`/`pb-safe`, `viewportFit: 'cover'`(`apps/web/src/app/[locale]/layout.tsx`).
  안전 영역 관련 변경은 실기기 확인 항목(`docs/DEVICE_TESTS.md`)으로 남깁니다.
- 검색 제안 목록·알림·시트는 영상 위에 열지 않습니다. 영상이 있으면 목록은 페이지 안에 자리를 차지해 영상을 아래로 밀어냅니다 (`SearchBox`의 `data-placement="inline"`).
- TV 화면(`.gk-tv`)은 스크롤 상자가 아닙니다 (`overflow: clip`). 영상 아래 안내가 필요하면 `data-notice="on"`으로 영상 높이를 줄여 자리를 만듭니다.

## 실기기 테스트

브라우저 흉내(Playwright)로 확인한 것과 **실제 기기**에서 확인한 것을 구분합니다.
실제 TV·휴대폰·차량 확인이 필요한 항목은 `docs/DEVICE_TESTS.md`에 "미완료"로 남기고, 완료라고 쓰지 않습니다.
