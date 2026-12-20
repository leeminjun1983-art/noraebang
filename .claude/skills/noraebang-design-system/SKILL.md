---
name: noraebang-design-system
description: 노래방 프로젝트의 디자인 시스템 규칙 (스킨 토큰, 대비, UI 키트, 17개 언어, YouTube 플레이어 정책). apps/web 또는 apps/admin의 화면·컴포넌트·색·글꼴·간격을 만들거나 바꿀 때 반드시 먼저 사용. 일반 디자인 스킬(frontend-design, web-design-guidelines)보다 우선한다.
---

# 노래방 디자인 시스템

이 프로젝트의 서비스 이름은 **노래방**입니다. 화면 문구·코드 주석·문서에 "카라오케", "karaoke"(사용자에게 보이는 문구), "ONAM"을 새로 쓰지 않습니다.
(기존 코드 식별자·테스트 파일 이름은 그대로 둡니다.)

## 우선순위

1. 사용자 지시와 `docs/` 결정 기록(`docs/DECISIONS.md`)
2. 이 스킬과 다른 `noraebang-*` 스킬
3. 일반 스킬 (`frontend-design`, `web-design-guidelines`, `vercel-react-best-practices`)

일반 스킬이 "독특한 글꼴·새 색을 고르라"고 해도, 이 프로젝트에서는 **스킨 토큰만** 씁니다.

## 스킨과 토큰

- 스킨 정의: `packages/themes/src/skins.ts` (`SKINS`, 기본값 `DEFAULT_SKIN_ID = 'premium-dark'`; 그 밖에 `neon-club`, `minimal-light`, `luxury-gold`).
- CSS 변수 생성: `packages/themes/src/css.ts` → `--gk-color-*`, `--gk-font-*`, `--gk-radius-*`, `--gk-shadow-*`, `--gk-motion-*`.
- Tailwind 프리셋: `packages/themes/tailwind-preset.cjs`. 컴포넌트는 아래 클래스만 사용하고 hex·rgb 값을 직접 쓰지 않습니다.
  - 색: `bg-canvas`, `bg-surface`, `bg-surface-alt`, `border-line`, `text-fg`, `text-muted`, `bg-primary`/`text-on-primary`, `text-primary-text`, `bg-accent`/`text-on-accent`, `bg-danger`/`text-on-danger`, `text-success`, `text-warning`, `ring-focus`, `text-lyric-active`/`text-lyric-inactive`
  - 모양: `rounded-skin-sm|md|lg|pill`, `shadow-skin-sm|md|lg|glow`
  - 글꼴: `font-sans`, `font-display`, `font-mono` (스킨이 정함)
- 새 색이 필요하면 컴포넌트가 아니라 **스킨 정의에 토큰을 추가**하고, 모든 스킨에 값을 넣습니다.
- 대비 검사: `packages/themes/src/contrast.ts`의 `CONTRAST_RULES`, `checkContrast`, `validateSkin`. 스킨을 바꾸면 이 검사가 통과해야 합니다 (본문 텍스트 WCAG AA 4.5:1 이상).

## UI 키트 (`@gk/ui`, `packages/ui/src`)

새 컴포넌트를 만들기 전에 있는 것을 먼저 씁니다.

- `Button` (`variant`, `size`; `md` 이상은 최소 44px — `min-h-11`; `sm`은 PC 밀집 목록에만), `Dialog`, `Icon`, `cn`
- `controls.tsx`: `TextField`, `SelectField`, `Switch`, `Slider`, `Segmented`, `Badge`, `Spinner`, `Notice`, `EmptyState`, `Panel`
- 관리자 화면 전용: `apps/admin/src/components/fields.tsx` (`ConfirmButton` 등)
- `toast`, `ErrorBoundary`, `spatial` + `useSpatialNavigation` (TV 리모컨 방향키 이동)
- 테스트 ID: `Button`은 `data-testid`, `Panel`·`Notice`·`EmptyState`·`Switch`·`Slider`·`Segmented`(관리자 `ConfirmButton` 포함)는 `testId` prop. `Panel`은 본문 패딩이 없으므로 안쪽에서 직접 줍니다.

## 문구와 언어

- 모든 사용자 문구는 `packages/i18n/locales/*.json` (17개 언어)에 키로 넣습니다. 한 언어만 추가하지 않습니다.
- 키가 겹치지 않게 확인합니다 (예전에 `settings.about` 중복 사고가 있었음).
- 아랍어·히브리어는 RTL입니다. `ml-*`/`mr-*` 대신 `ms-*`/`me-*`, `start`/`end`를 씁니다.
- 긴 언어(de, ru, ar)에서 글자가 잘리지 않는지 확인합니다. 노래 제목·가수 이름처럼 번역하면 안 되는 곳에는 `translate="no"`.
- 관리자 화면은 `useTx()`로 한국어·영어 두 언어를 씁니다.

## 접근성

- 터치 대상 최소 44×44px, 키보드 포커스가 보여야 합니다 (`focus` 토큰).
- 아이콘만 있는 버튼에는 `aria-label`. 선택형 버튼은 `aria-pressed`.
- 움직임은 `prefers-reduced-motion`을 존중합니다.

## YouTube 플레이어 정책 (절대 규칙)

- 공식 IFrame 플레이어만 사용합니다. 크기는 최소 200×200px이고 화면에서 가리지 않습니다.
- 플레이어 위에 광고를 가리거나 대체하는 요소, 로고·컨트롤을 숨기는 요소를 올리지 않습니다.
- 영상·음원을 추출·다운로드·가공하지 않습니다. 지역 제한·광고 차단 우회 기능을 만들지 않습니다.
  - 예외 하나 (D-120, 사용자가 YouTube 약관 위험을 알고 결정): 관리자 댄스 익히기에서 공유한 탭의 소리를 운영자 컴퓨터에서 특징값(음 높이·박자)으로만 바꿔 두 영상의 시간 차이를 찾습니다. 소리는 저장·전송하지 않고 시간 숫자 하나만 저장합니다. 이 예외를 다른 기능으로 넓히지 않습니다.
- 가사는 사용 권한이 확보된 데이터만 표시합니다.
