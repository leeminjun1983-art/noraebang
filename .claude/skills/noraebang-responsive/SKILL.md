---
name: noraebang-responsive
description: 노래방 프로젝트의 휴대폰·태블릿·PC·TV·차량 화면 반응형 규칙. 레이아웃, 화면 크기 분기, TV 리모컨 이동, 차량 모드를 만들거나 바꿀 때 사용. 일반 반응형·디자인 스킬보다 우선한다.
---

# 노래방 반응형 규칙

## 화면 구분 (Tailwind)

- 기본(접두사 없음) = **휴대폰 우선**. 360px 폭에서도 가로 스크롤이 생기면 안 됩니다.
- `xs` 400px → `md` 768px(태블릿) → `lg` 1024px(PC 여러 칸) → `xl` 1280px(넓은 화면).
  설정: `apps/web/tailwind.config.cjs` (`xs`만 추가, 나머지는 Tailwind 기본값).
- 호버 효과는 `future.hoverOnlyWhenSupported`가 켜져 있으므로 터치 기기에서 붙지 않습니다.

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
- 휴대폰에서 하단 탭과 겹치지 않게 합니다. 노치·홈 표시줄 안전 영역(`env(safe-area-inset-*)`)은 아직 쓰지 않으므로, 도입하면 실기기 확인 항목으로 남깁니다.

## 실기기 테스트

브라우저 흉내(Playwright)로 확인한 것과 **실제 기기**에서 확인한 것을 구분합니다.
실제 TV·휴대폰·차량 확인이 필요한 항목은 `docs/DEVICE_TESTS.md`에 "미완료"로 남기고, 완료라고 쓰지 않습니다.
