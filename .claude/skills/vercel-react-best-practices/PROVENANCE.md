# 출처 (Provenance)

- 원본: https://github.com/vercel-labs/agent-skills — `skills/react-best-practices` (스킬 이름 `vercel-react-best-practices`)
- 커밋: `18e8440f8e9eebe072fe1617bf19af957e942a97` (2026-12-11)
- 라이선스: MIT (원본 `SKILL.md` 머리말 `license: MIT`, 저장소 README의 "License: MIT"). 원본 저장소에 별도 LICENSE 파일은 없습니다.
- 변경: 없음 (폴더 전체 원본 복사, 마크다운과 `metadata.json`만 있음). 이 파일만 추가했습니다.
- 보안 검토: 스크립트·실행 파일 없음, 숨은 문자 없음. 링크는 문서 참고용과 코드 예시뿐입니다.

## 이 프로젝트에서의 적용 범위

노래방 웹은 Next.js **정적 내보내기**이고 API는 별도 Fastify 서버(`apps/server`)입니다.
그래서 서버 컴포넌트·Server Actions·RSC 직렬화·Vercel 배포 관련 규칙은 **적용하지 않습니다**.
클라이언트 렌더링, 리렌더 줄이기, 번들 크기, 자바스크립트 성능 규칙만 참고합니다.
프로젝트 전용 스킬(`noraebang-architecture` 등)과 다르면 **프로젝트 스킬이 우선**합니다.
