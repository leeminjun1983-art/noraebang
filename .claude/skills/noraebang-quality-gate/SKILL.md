---
name: noraebang-quality-gate
description: 노래방 프로젝트의 코드 품질·검증 절차 (타입검사, eslint, vitest, playwright, 전체 QA, 요구사항 태그, 비밀값 검사, 커밋 규칙). 코드를 바꾼 뒤 보고·커밋하기 전에 반드시 사용.
---

# 노래방 품질 검증 절차

사용자에게 테스트를 맡기기 전에 **직접 먼저 검증**합니다. 보고할 때는 "직접 확인한 것"과 "확인하지 못한 것(실기기 등)"을 나눠 씁니다.

## 순서

1. 타입: `pnpm typecheck`
2. 린트: `npx eslint .` (`prettier --write`로 전체 포맷을 바꾸지 않습니다)
3. 단위·통합 테스트 (PostgreSQL 필요):
   `TEST_DATABASE_URL='postgres://gk:gk_local_test@localhost:5432/gk_test' npx vitest run`
4. 화면 테스트: 먼저 빌드 `node scripts/build.mjs`, 그다음
   `npx playwright test <파일> --project e2e --trace off --reporter=line` (화면 비교는 `--project visual`)
5. 전체 QA (약 25분, 백그라운드로): `pnpm qa` 후 `pnpm qa:gate`

**실패한 테스트가 있으면 커밋하지 않습니다.** 명령을 `&&`로 이어 붙여도 실패를 놓칠 수 있으니 테스트를 따로 먼저 돌립니다.

## 요구사항 태그

- 모든 테스트 이름에 요구사항 태그를 붙입니다. 예: `[F-M02-17]`.
- 새 태그는 `packages/quality-check/src/registry.ts`에 먼저 등록합니다 (등록하지 않으면 quality-check 테스트가 실패).

## 비밀값

- 저장소는 공개입니다. 커밋 전 검사:
  `git diff --cached | grep -nE "(AIza[0-9A-Za-z_-]{20,}|PRIVATE KEY|BEGIN .*KEY)"`
- API 키·관리자 비밀번호는 환경변수로만. `.env` 파일은 커밋하지 않습니다.
- 개인 정보(이메일 등)를 코드·문서·외부 요청에 넣지 않습니다.

## 커밋

- 코드 변경 커밋 뒤에, QA 결과(`docs/TEST_REPORT.md`, `docs/REQUIREMENTS.md`, `docs/DEVICE_TESTS.md`, `reports/qa/latest.json`)는 "QA report after …" 커밋으로 따로 올립니다.
- 결정이 생기면 `docs/DECISIONS.md`에 번호(D-0xx)로 기록합니다.
- 푸시 후 GitHub CI 2개 검사가 통과해야 Render가 자동 배포합니다. 배포 확인: `/api/version`.

## 실기기

실제 휴대폰·TV·차량·마이크 확인이 필요한 항목은 `docs/DEVICE_TESTS.md`에 미완료로 남깁니다. 브라우저 흉내만으로 완료라고 쓰지 않습니다.
