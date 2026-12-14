# 테스트 보고서

> 이 문서는 자동으로 만들어집니다 (`pnpm qa`). 직접 고치지 마세요 — 다음 검수 때 덮어씁니다.

- 검수 시각: 2026-12-14T17:49:16.319Z
- 코드 버전: `9088349f72b2` (소스 지문 `b60d634b29d28fa5`)
- 앱 버전: 0.1.0
- **배포 판정: ⛔ 배포 차단 (사유 2건)**

판정 표시: ✅ 통과 · ❌ 실패 · ⬜ 미실행(아직 구현되지 않았거나 테스트가 없음) · 🔑 외부 서비스 설정 필요 · 📱 실기기 검사 필요

## 1. 실행 단계

| 단계 | 결과 | 소요 시간 | 비고 |
| --- | --- | --- | --- |
| 타입 검사 (typecheck) | ✅ 성공 | 10.9초 |  |
| 코드 규칙 검사 (lint) | ✅ 성공 | 6.2초 |  |
| 단위·통합 테스트 (vitest) | ✅ 성공 | 18.4초 |  |
| 운영용 빌드 (build) | ✅ 성공 | 34.8초 |  |
| 브라우저 테스트 — 사용자 시나리오·화면 검사 (playwright) | ❌ 실패 | 1399.0초 | exit code 1 |
| 실기기 검사 기록 확인 (device sign-offs) | ✅ 성공 | 0.0초 |  |

## 2. 자동 테스트 합계

전체 1126건 — 통과 1125 · 실패 1 · 건너뜀 0

## 3. 항목별 판정 합계

| 판정 | 건수 |
| --- | --- |
| ✅ 통과 | 170 |
| ❌ 실패 | 2 |
| ⬜ 미실행 | 0 |
| 🔑 외부 서비스 설정 필요 | 7 |
| 📱 실기기 검사 필요 | 25 |

## 4. 모듈별 현황

| 모듈 | 이름 | 개발 단계 | 기능 수 | 통과 | 실패 | 미실행 | 외부 설정 필요 | 실기기 필요 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M01 | 국가·언어 자동 감지 | 1단계 | 5 | 5 | 0 | 0 | 0 | 1 |
| M02 | 글로벌 노래 검색 | 2단계 | 15 | 15 | 0 | 0 | 2 | 1 |
| M03 | YouTube 영상 재생 | 2단계 | 10 | 10 | 0 | 0 | 0 | 6 |
| M04 | 예약 대기열 | 2단계 | 9 | 9 | 0 | 0 | 0 | 1 |
| M05 | 원어 가사·싱크 | 3단계 | 9 | 9 | 0 | 0 | 1 | 1 |
| M06 | 국가별 발음 가사 | 3단계 | 13 | 13 | 0 | 0 | 0 | 1 |
| M07 | TV 연결·QR 리모컨 | 4단계 | 8 | 8 | 0 | 0 | 0 | 5 |
| M08 | 다중 사용자 룸 | 4단계 | 8 | 8 | 0 | 0 | 0 | 2 |
| M09 | 휴대폰 무선 마이크 (실험) | 6단계 | 5 | 5 | 0 | 0 | 1 | 2 |
| M10 | 차량 블루투스 모드 | 6단계 | 4 | 4 | 0 | 0 | 0 | 2 |
| M11 | 디자인 스킨 | 1단계 | 6 | 5 | 1 | 0 | 0 | 1 |
| M12 | 댄스 코치 | 5단계 | 13 | 13 | 0 | 0 | 1 | 1 |
| M13 | 댄스 캐릭터 | 5단계 | 5 | 5 | 0 | 0 | 0 | 1 |
| M14 | 관리자 대시보드 | 1단계 | 12 | 12 | 0 | 0 | 0 | 0 |
| M15 | 광고·수익화 | 6단계 | 4 | 4 | 0 | 0 | 1 | 0 |
| M16 | 자동 검수·테스트 | 7단계 | 6 | 5 | 1 | 0 | 0 | 0 |
| M17 | 사용자 설정·즐겨찾기·최근 기록 | 1단계 | 5 | 5 | 0 | 0 | 0 | 0 |
| M18 | 오류 로그·성능·보안 | 1단계 | 8 | 8 | 0 | 0 | 0 | 0 |
| M19 | 배포·업데이트·버전 | 7단계 | 6 | 6 | 0 | 0 | 1 | 1 |

## 5. 배포 차단 사유

| 사유 | 내용 |
| --- | --- |
| 빌드·검사 단계 실패 | 브라우저 테스트 — 사용자 시나리오·화면 검사 (playwright): exit code 1 |
| 테스트 실패 | tests/visual/room-screens.spec.ts › room screens at pc size › the phone remote has no layout problems in any language or skin (pc) [F-M16-06][F-M11-05] |

참고 사항:

- 외부 서비스·계약이 필요한 항목 7개 / 7 item(s) need an external service or contract
- 실제 기기 확인이 남은 항목 25개 / 25 item(s) still need a real-device check

## 6. 실패 기록

### 6.1 room screens at pc size › the phone remote has no layout problems in any language or skin (pc) [F-M16-06][F-M11-05]

- 관련 항목: F-M16-06, F-M11-05
- 파일: `tests/visual/room-screens.spec.ts` (playwright)
- 시각: 2026-12-14T17:49:16.319Z · 코드 버전: `9088349f72b2`
- 재현 방법: `pnpm exec playwright test tests/visual/room-screens.spec.ts -g "the phone remote has no layout problems in any language or skin (pc) [F-M16-06][F-M11-05]"`
- 첨부(화면 캡처·로그): `reports/qa/failures/01-attachments-pc-remote-join-en-premium-dark-70abc479aa5bd00c5aa277fc5c837b4d2e6ae06a.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-en-premium-dark-6ff4057d07c438207e8a4df21a604ad09aaea205.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-en-premium-dark-a1ba7fa72018f37efd575732c4b39f27dc4860e3.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-en-premium-dark-84b62570c770362623acb64b2062422053e37ff8.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-en-premium-dark-48ea3bbd4c9f475bb890ccdd8a61b518319ecfc7.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-en-premium-dark-3d22f0e04530e1a6a2298587e7cf7e7eb69df2e0.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-en-premium-dark-97dcf5ac7c8d0fc7b667857bc54e42b7ab0bde7b.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-ko-premium-dark-8cd02b937abe303221635336eb222323a5e179c6.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-ko-premium-dark-2ce0324fdd2e2ba9392cc50e6288f95d9341aea9.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-ko-premium-dark-4a6838b022cc65531a1f3222172bf186783818c4.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-ko-premium-dark-8bc7423ebd30c2efa629e0bc6446621ff157f214.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-ko-premium-dark-ff7fce2d64abadbda5634dba3adbf00e04fae7df.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-ko-premium-dark-2ea3422e03d5510436706f0ff18a10f6882f413d.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-ko-premium-dark-e72568d357ee31d059dcf3d2c6c1140f931e7306.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-ja-premium-dark-3da423bc5f1eb09424a4a287651df5dfc0852fcf.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-ja-premium-dark-795ed0a7192af9fa8e1fc18c94522c2fb75ee7d0.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-ja-premium-dark-9c1742c87a143785fce6db8705028e0ecc8e6d55.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-ja-premium-dark-f034b502666fa27762080699feeb34003485d447.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-ja-premium-dark-d46a4aab3b03b68fd217036d6ac4985ef33c3b9e.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-ja-premium-dark-dd2a99c582a5e2fd492abe487c8aa461b46ff0a6.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-ja-premium-dark-e7cb691e8d53928f041174fde4775212d79c332c.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-zh-CN-premium-dark-ff335da927a0aa88e2c77c2b26f9c76b20ed2a9f.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-zh-CN-premium-dark-f71895d892bc1bdd9bc08e0b4cd7f61c72f14840.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-zh-CN-premium-dark-7928683965d649d4a8b0818893a0e464294b4b56.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-zh-CN-premium-dark-9434cff72d50a0d3560127ef98ac910d7ea9f5b2.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-zh-CN-premium-dark-34f08040930daba68f123730a2fd479f95310264.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-zh-CN-premium-dark-3dd791155e129b2083224a756fcdac46c084ff2e.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-zh-CN-premium-dark-49bb3a5b130d6ead2b3df47fb5ee27a344ddd0b3.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-zh-TW-premium-dark-66c7f2d7cd82799e73e21a8a2b1ef15b0144d2b7.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-zh-TW-premium-dark-36003cba506c0fa0e7aa66dfcf2cde6c96486e7b.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-zh-TW-premium-dark-1640fde231b58e10907441d676c34176f326bd1c.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-zh-TW-premium-dark-f91143cb0ba3127498ac18c5684c6e5f2f48b07d.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-zh-TW-premium-dark-f63dd4c0489054485287afb3d4741818990b79d4.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-zh-TW-premium-dark-792378837229e6dadeeef9da097e9535c394b499.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-zh-TW-premium-dark-44b7d56f1e0c3ba567cf49bc1665ecd94867c62e.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-es-premium-dark-38228bdce858c6a1e7aa3c33fac544d6c67ec178.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-es-premium-dark-814d20b6c62e8f4fcdfd5dda2fae5cb8917f5c5c.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-es-premium-dark-5d648aab74f8b1651c3c2fd4bab9f6d030a7a56c.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-es-premium-dark-f9d1e065270bbdba9b3f8ac33d1cd1e05ef18d4d.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-es-premium-dark-52d5d507d4309cad400c3cc9fa26cc55a49fdd88.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-es-premium-dark-3cf67ccce07aea63bd149fb576e13518efb6f1a5.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-es-premium-dark-5d039c3dca9d1d82b5feb571b9270b059af06a50.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-pt-premium-dark-651e29c161547ca6c27f51749164aaee960216b9.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-pt-premium-dark-a05567525744a602168b7520d995631e4d8d8c97.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-pt-premium-dark-ba23a961c5617d6279b391533e833fde42baa666.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-pt-premium-dark-073fab2d6f3f72a24a69c9bd5b69833b7e9b9dcd.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-pt-premium-dark-099ea9020b56182a4ba4b4639024351a97b19f50.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-pt-premium-dark-46e6318e611991f666f71999a2a4a09115da3bec.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-pt-premium-dark-fcd7ad0a1430909d38051756eac806544ac54248.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-fr-premium-dark-c4c90db33d8dc9c7475a2b57cd2bf5280b454310.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-fr-premium-dark-634ed8faa67b0a674b34aa1b85ed6659c56a6b84.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-fr-premium-dark-2f9045a54975687f98a078a116793c3b62830aa4.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-fr-premium-dark-bcaa6a99831a4c2fa523f2f423ab75a4ec747b4f.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-fr-premium-dark-aff3fa1f74744c82b21743ab60810f9b5eca1f32.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-fr-premium-dark-c1764912777f51647a23722f5777e331655f65c6.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-fr-premium-dark-5f07f8c013c4fad4cb4e5ab31cfd4abb27b19087.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-de-premium-dark-7ea09cb51b42ab5a2468fcb89e0511033e3d97de.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-de-premium-dark-2800578389f01056dc8dddeca6edb2e7bcf8d4ec.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-de-premium-dark-a5c8ad8dfa4e48facd01c032ffa5bb66f807aab1.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-de-premium-dark-24f8b8327b8207a38f54d317bfd246479be3c51d.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-de-premium-dark-b682f92373069b46d9a02a255fa6a2e96366fecd.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-de-premium-dark-56bda2f93b72df7568092673d0fe17ff6abda27b.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-de-premium-dark-9e678331a98e90b5a815e47b23a3d0f501bf95d8.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-ru-premium-dark-43ecd0bb43185b3bc6372c1ad04f5567ef7784db.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-ru-premium-dark-d864d2b79aedafc9be6757fcbe5b9b4d325fe82f.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-ru-premium-dark-2d7b90a8d9b2064d6cace1b95d0efe143683b8e9.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-ru-premium-dark-f8383fa1faf1c1dd86c5e3cb6fd7ad95f4d97a92.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-ru-premium-dark-a1f8ae5854b369157def22d1de2a4052f27cb948.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-ru-premium-dark-e604d6f3920c0f8de939ad22f1c44e49b1e5d616.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-ru-premium-dark-af02dff181819876cb78eed99b7ec2768ae8556d.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-tr-premium-dark-394bdc26148a35c1ef741f6326532dc5d823b42e.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-tr-premium-dark-483e9124c0519b292772bf770017321fc6cfab15.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-tr-premium-dark-5d66c99e34a5b2198a2edb3bc8f8a7c53cc0d206.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-tr-premium-dark-76dfe2dc855e82de84863de5646e3373b497243b.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-tr-premium-dark-b562fbbebe90453b4863ca7597aa44ab38460438.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-tr-premium-dark-1307151d3b25a13be3d1d73d9f8dbe66cc475b92.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-tr-premium-dark-495a3e5e7485337da768e9449c4cb092fdcb0c4c.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-ar-premium-dark-6d7ab6bd5a79a5ee7a7448adf4bd615402d115d8.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-ar-premium-dark-e96eecd4aad75b64d720836b9a38e01047a55651.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-ar-premium-dark-b6fc28b727c729f896bcce58390cbde36dbdf026.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-ar-premium-dark-9aaeaecf1eaa4d2355d1716a1370ea5b08ced219.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-ar-premium-dark-2226de4b00e5dcdee73c0712ad9ea8b2088e68b5.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-ar-premium-dark-2f4570c0099a6b9d6692ea76b38976511377e0a3.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-ar-premium-dark-7a9ad71a2d265bf6a3d23f4bed5b01205f1a73d8.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-he-premium-dark-604b811604d75699b1ed6fd95b475c6a08d0cbc2.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-he-premium-dark-4afd8cfbb4b7ad01f3a5d71d21cbc61068060f8c.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-he-premium-dark-d3a56e58c3afe23fe65385961df80656f0f99ef4.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-he-premium-dark-6a7368fe612efffd4f47832323dbbb39d1ffb670.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-he-premium-dark-4e4e0d30bffb3a334e2caea552d0d1bf20d63a4f.jpg`, `reports/qa/failures/01-attachments-pc-remote-no-screen-he-premium-dark-2d3321710e92fe35dc0a7ff4ce387b4fc6e84b29.jpg`, `reports/qa/failures/01-attachments-pc-remote-ended-he-premium-dark-0212826542b9a4ee75f73c05d9492a51b281e593.jpg`, `reports/qa/failures/01-attachments-pc-remote-join-hi-premium-dark-c797ffaf40875743c61264a3176d2d6286d6260e.jpg`, `reports/qa/failures/01-attachments-pc-remote-idle-hi-premium-dark-fa571be404b817432b67679f28f54ba9ca4a9b8c.jpg`, `reports/qa/failures/01-attachments-pc-remote-playing-hi-premium-dark-3ee9f2832a0cf07254f5c30ec0cfc7ab68843927.jpg`, `reports/qa/failures/01-attachments-pc-remote-screen-settings-hi-premium-dark-0e0a37556f168fe79690fe4b061f9b6972e70a48.jpg`, `reports/qa/failures/01-attachments-pc-remote-room-hi-premium-dark-a2ff4fedf190ac4fb4fef9bda9e015446f4bcaa6.jpg`, `reports/qa/failures/01-visual-room-screens-room-s-0ce6e--skin-pc-F-M16-06-F-M11-05--test-failed-2.png`, `reports/qa/failures/01-visual-room-screens-room-s-0ce6e--skin-pc-F-M16-06-F-M11-05--test-failed-1.png`, `reports/qa/failures/01-visual-room-screens-room-s-0ce6e--skin-pc-F-M16-06-F-M11-05--error-context.md`

```
Error: expect(locator).toBeVisible() failed

Locator: getByTestId('remote-no-screen')
Expected: visible
Timeout: 8000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByTestId('remote-no-screen') with timeout 8000ms
  - waiting for getByTestId('remote-no-screen')

```

## 7. 기능별 판정

### M01 국가·언어 자동 감지

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M01-01 | 브라우저 언어로 화면 언어를 자동 선택한다 (미지원 언어는 영어) | 핵심 | ✅ 통과 | 11건 |  |
| F-M01-02 | 국가 추정은 검색 우선순위의 보조 신호로만 쓰고, 사용자가 검색 국가를 바꿀 수 있다 |  | ✅ 통과 | 7건 |  |
| F-M01-03 | 사용자가 언어를 직접 바꿀 수 있고 선택이 유지된다 |  | ✅ 통과 | 5건 |  |
| F-M01-04 | 제공하는 모든 언어의 번역이 빠짐없이 존재한다 |  | ✅ 통과 | 39건 |  |
| F-M01-05 | 오른쪽에서 왼쪽으로 쓰는 언어의 화면 방향을 지원한다 |  | ✅ 통과 | 4건 |  |

### M02 글로벌 노래 검색

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M02-01 | 제목·가수·조합으로 검색하고 결과에 썸네일·제목·채널·길이·재생·예약 버튼을 보여준다 | 핵심 | ✅ 통과 | 2건 |  |
| F-M02-02 | 어떤 언어로 검색해도 다른 나라 노래를 찾을 수 있다 (한국어 검색을 한국 노래로 제한하지 않음) |  | ✅ 통과 | 4건 |  |
| F-M02-03 | 오타·띄어쓰기 차이를 허용한다 |  | ✅ 통과 | 9건 |  |
| F-M02-04 | 국가별 검색 키워드 프로필을 적용한다 |  | ✅ 통과 | 9건 |  |
| F-M02-05 | 결과 우선순위: 노래방 반주 > 신뢰 채널 > 가사 영상 > 공식 MV > 기타 | 핵심 | ✅ 통과 | 14건 |  |
| F-M02-06 | 관리자가 우선순위·제외 규칙과 키워드 프로필을 조정할 수 있다 |  | ✅ 통과 | 12건 |  |
| F-M02-07 | 검색 제공자 미설정·할당량 초과·오류를 사실대로 안내하고 대안을 제시한다 |  | ✅ 통과 | 24건 |  |
| F-M02-08 | YouTube 링크나 영상 ID로 곡을 직접 추가할 수 있다 | 핵심 | ✅ 통과 | 5건 |  |
| F-M02-09 | 첫 화면에 추천·빠른 검색 영역을 제공한다 |  | ✅ 통과 | 2건 |  |
| F-M02-10 | 검색 결과를 캐시하고 API 사용량을 기록한다 |  | ✅ 통과 | 4건 |  |
| F-M02-11 | 브랜드명은 검색 키워드일 뿐 제휴 DB가 아님을 알린다 |  | ✅ 통과 | 1건 |  |
| F-M02-12 | 검색 API는 입력을 검증하고 요청 횟수를 제한한다 | 보안 | ✅ 통과 | 7건 |  |
| F-M02-13 | 검색어를 몇 글자만 입력해도 추천 검색어를 보여준다 (초성 검색 포함, 글자마다 YouTube에 묻지 않음) |  | ✅ 통과 | 13건 |  |
| F-M02-14 | 실제 재생 결과를 기록해 재생되는 영상·채널을 위로, 실제로 거부된 영상은 "이 사이트에서 재생 불가"로 맨 아래에, 채널로만 추정되는 영상은 "막혔을 수 있음"으로 그 위에 재생 버튼과 함께 둔다 |  | ✅ 통과 | 17건 |  |
| F-M02-15 | 검색·가사를 불러오지 못한 원인(서버에 연결할 수 없음 등)을 구분해 알려준다 |  | ✅ 통과 | 3건 |  |

### M03 YouTube 영상 재생

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M03-01 | YouTube 공식 플레이어로 재생·일시정지한다 | 핵심 | ✅ 통과 | 16건 |  |
| F-M03-02 | 재생 종료를 감지해 다음 예약곡을 자동으로 재생한다 | 핵심 | ✅ 통과 | 6건 |  |
| F-M03-03 | 삭제·비공개·임베드 금지·지역 제한 영상을 감지해 안내한다. 삭제·비공개 영상은 다음 곡으로 넘어가고, 임베드 금지·지역 제한 영상은 YouTube에서 열거나 건너뛸 수 있다 | 핵심 | ✅ 통과 | 8건 |  |
| F-M03-04 | 자동 재생이 막히면 명확한 재생 버튼을 보여준다 |  | ✅ 통과 | 3건 |  |
| F-M03-05 | 플레이어가 화면 크기에 맞게 조정되고 필수 요소를 가리지 않는다 |  | ✅ 통과 | 3건 |  |
| F-M03-06 | 플레이어를 불러오지 못하면 안내하고 다시 시도할 수 있다 |  | ✅ 통과 | 6건 |  |
| F-M03-07 | 영상·음원 추출, 다운로드, 광고 차단, 지역 제한 우회를 하지 않는다 | 보안 | ✅ 통과 | 6건 |  |
| F-M03-09 | YouTube에서만 재생되는 영상은 YouTube에서 열어 부르고, 영상 길이로 끝을 추정해 화면으로 돌아오면 예약한 다음 곡을 이어서 재생한다 (제한을 우회하지 않음) |  | ✅ 통과 | 14건 |  |
| F-M03-08 | 재생이 막힌 영상이면 재생 가능한 다른 영상을 바로 보여주고 한 번에 바꿀 수 있다 |  | ✅ 통과 | 12건 |  |
| F-M03-10 | 운영자가 한 채널의 조회수 높은 영상을 자기 기기의 공식 플레이어로 한 곡씩 잠깐 틀어 보고 재생됨·거부됨(플레이어 코드)·판정 불가를 표로 확인할 수 있다 (플레이어를 가리거나 내려받지 않음) |  | ✅ 통과 | 11건 |  |

### M04 예약 대기열

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M04-01 | 예약 추가·취소 | 핵심 | ✅ 통과 | 6건 |  |
| F-M04-02 | 순서 변경과 우선 재생(다음 곡으로 올리기) | 핵심 | ✅ 통과 | 5건 |  |
| F-M04-03 | 전체 삭제 |  | ✅ 통과 | 2건 |  |
| F-M04-04 | 현재 곡과 대기 곡을 구분하고 제목·가수·순서·예약자·길이를 보여준다 |  | ✅ 통과 | 2건 |  |
| F-M04-05 | 중복 예약 정책을 룸 설정에 따라 적용한다 |  | ✅ 통과 | 5건 |  |
| F-M04-06 | 새로고침 후에도 대기열이 복구된다 | 핵심 | ✅ 통과 | 6건 |  |
| F-M04-07 | 대기열이 비면 종료 화면과 검색 안내를 보여준다 |  | ✅ 통과 | 4건 |  |
| F-M04-08 | 여러 사용자가 동시에 예약해도 서버 기준으로 순서가 정해진다 | 핵심 | ✅ 통과 | 5건 |  |
| F-M04-09 | 다음 곡·곡 건너뛰기 | 핵심 | ✅ 통과 | 4건 |  |

### M05 원어 가사·싱크

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M05-01 | 가사 패널은 영상과 독립적이며 원문·발음·동시·숨김 모드를 지원한다 |  | ✅ 통과 | 3건 |  |
| F-M05-02 | 글자 크기·줄 간격·배경 투명도·강조 색을 조절할 수 있다 |  | ✅ 통과 | 4건 |  |
| F-M05-03 | 시간 정보가 있으면 현재 줄을 강조한다 |  | ✅ 통과 | 9건 |  |
| F-M05-04 | 시간 정보가 없으면 일반 가사와 "싱크 미지원" 안내를 보여준다 |  | ✅ 통과 | 3건 |  |
| F-M05-05 | 영상별 싱크 오프셋을 조정하고 저장한다 |  | ✅ 통과 | 4건 |  |
| F-M05-06 | 사용 권한이 확인된 가사만 표시한다 | 보안 | ✅ 통과 | 16건 |  |
| F-M05-07 | 가사가 없어도 재생과 예약은 정상 동작한다 | 핵심 | ✅ 통과 | 5건 |  |
| F-M05-08 | 관리자가 LRC 형식 가사를 등록할 수 있다 |  | ✅ 통과 | 10건 |  |
| F-M05-09 | 가사가 영상 안에 들어 있는 반주·가사 영상은 "가사는 영상 안에 표시됩니다"라고 안내한다 |  | ✅ 통과 | 1건 |  |

### M06 국가별 발음 가사

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M06-01 | 일본어 → 한글 발음 |  | ✅ 통과 | 3건 |  |
| F-M06-02 | 일본어 → 로마자 |  | ✅ 통과 | 5건 |  |
| F-M06-03 | 한국어 → 로마자 |  | ✅ 통과 | 46건 |  |
| F-M06-04 | 한국어 → 가타카나 |  | ✅ 통과 | 46건 |  |
| F-M06-05 | 영어 → 한글 (철자 치환이 아닌 발음 사전 기반) |  | ✅ 통과 | 63건 |  |
| F-M06-06 | 중국어 → 병음 |  | ✅ 통과 | 2건 |  |
| F-M06-07 | 언어 쌍별 지원 수준을 표시하고, 미지원 쌍은 원문과 상태를 안내한다 |  | ✅ 통과 | 11건 |  |
| F-M06-08 | 발음 켜기·끄기, 표시 문자 변경, 크기 조절, 줄 단위 동기화 |  | ✅ 통과 | 3건 |  |
| F-M06-09 | 변환 결과를 캐시한다 |  | ✅ 통과 | 1건 |  |
| F-M06-10 | 관리자가 수정한 발음을 우선 적용한다 |  | ✅ 통과 | 5건 |  |
| F-M06-11 | 사용자가 발음 수정을 제안할 수 있다 |  | ✅ 통과 | 4건 |  |
| F-M06-12 | 위치보다 앱 표시 언어를 기준으로 발음 문자를 고른다 |  | ✅ 통과 | 5건 |  |
| F-M06-13 | 발음 변환 정확도를 보장한다고 표시하지 않는다 (참고용 안내) |  | ✅ 통과 | 2건 |  |

### M07 TV 연결·QR 리모컨

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M07-01 | TV 화면에 QR코드와 접속 코드를 표시한다 | 핵심 | ✅ 통과 | 4건 |  |
| F-M07-02 | 휴대폰 리모컨으로 검색·예약·대기열·재생·일시정지·다음 곡·가사 모드를 조작한다 | 핵심 | ✅ 통과 | 7건 |  |
| F-M07-03 | 실시간 양방향 통신으로 화면이 즉시 동기화된다 | 핵심 | ✅ 통과 | 17건 |  |
| F-M07-04 | 연결이 끊기면 다시 접속해 서버의 현재 상태를 반영한다 | 핵심 | ✅ 통과 | 12건 |  |
| F-M07-05 | TV 리모컨(방향키)으로 포커스를 이동해 조작할 수 있다 |  | ✅ 통과 | 5건 |  |
| F-M07-06 | 추측하기 어려운 룸 토큰을 쓰고 룸이 끝나면 무효화한다 | 보안 | ✅ 통과 | 12건 |  |
| F-M07-07 | 리모컨에서 댄스 난이도·캐릭터·스킨을 바꿀 수 있다 (허용된 경우) |  | ✅ 통과 | 2건 |  |
| F-M07-08 | TV 화면은 큰 글씨와 분명한 포커스 표시를 사용한다 |  | ✅ 통과 | 6건 |  |

### M08 다중 사용자 룸

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M08-01 | 룸 생성, QR·코드로 참여, 닉네임 입력 | 핵심 | ✅ 통과 | 21건 |  |
| F-M08-02 | 참여자 목록과 예약자 표시 |  | ✅ 통과 | 11건 |  |
| F-M08-03 | 호스트와 게스트의 권한을 구분한다 | 보안 | ✅ 통과 | 12건 |  |
| F-M08-04 | 호스트가 사용자를 내보낼 수 있다 |  | ✅ 통과 | 25건 |  |
| F-M08-05 | 룸 종료 |  | ✅ 통과 | 27건 |  |
| F-M08-06 | 서버가 재시작돼도 룸 상태가 복구된다 |  | ✅ 통과 | 8건 |  |
| F-M08-07 | 중복 접속과 잘못된 코드를 처리한다 | 보안 | ✅ 통과 | 31건 |  |
| F-M08-08 | 여러 사람이 동시에 조작해도 상태가 일관된다 | 핵심 | ✅ 통과 | 5건 |  |

### M09 휴대폰 무선 마이크 (실험)

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M09-01 | 마이크 권한 요청, 켜기·끄기, 연결 상태 표시 |  | ✅ 통과 | 7건 |  |
| F-M09-02 | 지연 시간을 측정해 보여주고, 지연이 크면 실시간 품질을 보장하지 않는다고 알린다 |  | ✅ 통과 | 4건 |  |
| F-M09-03 | 하울링 주의 안내 |  | ✅ 통과 | 1건 |  |
| F-M09-04 | 지원되지 않는 환경을 감지하고 일반 노래방으로 계속 사용할 수 있다 |  | ✅ 통과 | 8건 |  |
| F-M09-05 | 룸을 통한 WebRTC 연결 신호 교환 |  | ✅ 통과 | 5건 |  |

### M10 차량 블루투스 모드

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M10-01 | 큰 버튼 화면에서 검색·예약·재생 제어·현재 곡 확인 |  | ✅ 통과 | 3건 |  |
| F-M10-02 | 운전자 안전 안내를 확인해야 시작한다 |  | ✅ 통과 | 2건 |  |
| F-M10-03 | 잠금 화면·백그라운드 재생 제한을 알리고 블루투스를 제어한다고 표시하지 않는다 |  | ✅ 통과 | 2건 |  |
| F-M10-04 | 지원 기기에서 화면 꺼짐을 방지한다 |  | ✅ 통과 | 3건 |  |

### M11 디자인 스킨

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M11-01 | Premium Dark(기본)·Neon Club 스킨을 제공하고 선택 즉시 적용한다 |  | ✅ 통과 | 4건 |  |
| F-M11-02 | 색상·글꼴·간격·둥근 정도·그림자·움직임을 디자인 토큰으로 정의하고 대비를 자동 검사한다 |  | ✅ 통과 | 7건 |  |
| F-M11-03 | 스킨 선택을 브라우저에 저장하고 첫 화면부터 적용한다 |  | ✅ 통과 | 4건 |  |
| F-M11-04 | 관리자가 스킨 사용 여부·기본 스킨·색상을 관리하며 읽기 어려운 색은 거부된다 |  | ✅ 통과 | 2건 |  |
| F-M11-05 | 스킨이나 화면 크기를 바꿔도 화면이 잘리거나 가로로 밀리지 않는다 |  | ❌ 실패 | 105건 |  |
| F-M11-06 | TV 화면은 같은 디자인 토큰으로 별도 배치를 쓴다 |  | ✅ 통과 | 5건 |  |

### M12 댄스 코치

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M12-01 | 화면을 뮤직비디오·가사·댄스 캐릭터·조작 버튼 영역으로 나눈다 |  | ✅ 통과 | 2건 |  |
| F-M12-02 | 초급·중급·고급은 속도가 아니라 동작 구성 자체가 다르다 | 핵심 | ✅ 통과 | 2건 |  |
| F-M12-03 | 구간 반복과 시작 위치 선택 |  | ✅ 통과 | 3건 |  |
| F-M12-04 | 동작별 안내 표시 |  | ✅ 통과 | 2건 |  |
| F-M12-05 | 거울 보기 |  | ✅ 통과 | 1건 |  |
| F-M12-06 | 속도 조절 |  | ✅ 통과 | 1건 |  |
| F-M12-07 | 연습 진행률 |  | ✅ 통과 | 2건 |  |
| F-M12-08 | 곡별 안무 지원 상태(전체·일부·기본 연습 동작만·미지원)를 표시한다 |  | ✅ 통과 | 8건 |  |
| F-M12-09 | 곡의 박자에 맞춘다 (박자 직접 맞추기 포함) |  | ✅ 통과 | 2건 |  |
| F-M12-10 | 사용자가 동의한 경우에만 카메라를 켠다 | 보안 | ✅ 통과 | 1건 |  |
| F-M12-11 | 관절 위치로 팔 동작 유사도·몸 방향·타이밍을 비교해 점수를 낸다 |  | ✅ 통과 | 11건 |  |
| F-M12-12 | 분석 결과는 참고용임을 알리고 카메라 영상을 서버에 저장하지 않는다 | 보안 | ✅ 통과 | 2건 |  |
| F-M12-13 | 카메라가 없어도 댄스 코치를 쓸 수 있다 |  | ✅ 통과 | 2건 |  |

### M13 댄스 캐릭터

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M13-01 | 아이돌·로봇·닌자·귀여운 동물·기본 댄서 캐릭터를 고를 수 있다 |  | ✅ 통과 | 5건 |  |
| F-M13-02 | 외형과 동작 데이터를 분리하고 공통 뼈대·동작 인터페이스를 쓴다 |  | ✅ 통과 | 3건 |  |
| F-M13-03 | 선택한 캐릭터는 곡이 바뀌어도 유지되고 설정에서 초기화할 수 있다 |  | ✅ 통과 | 3건 |  |
| F-M13-04 | 캐릭터를 불러오지 못하면 기본 캐릭터로 대체한다 |  | ✅ 통과 | 9건 |  |
| F-M13-05 | 3D를 쓸 수 없는 기기에서는 간단한 2D 표시로 대체한다 |  | ✅ 통과 | 11건 |  |

### M14 관리자 대시보드

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M14-01 | 관리자 화면은 인증이 필요하다 (기본 계정 없음, 반복 실패 시 잠금) | 핵심·보안 | ✅ 통과 | 9건 |  |
| F-M14-02 | 설정 입력값을 검증한다 |  | ✅ 통과 | 17건 |  |
| F-M14-03 | 설정 변경이 서비스에 반영된다 |  | ✅ 통과 | 13건 |  |
| F-M14-04 | 설정 변경 이력을 남긴다 |  | ✅ 통과 | 6건 |  |
| F-M14-05 | 잘못된 설정은 저장되지 않고, 저장된 값이 손상돼도 기본값으로 동작한다 | 핵심 | ✅ 통과 | 11건 |  |
| F-M14-06 | 기본값으로 복원할 수 있다 |  | ✅ 통과 | 1건 |  |
| F-M14-07 | 관리자 화면을 휴대폰 크기에서도 쓸 수 있다 |  | ✅ 통과 | 4건 |  |
| F-M14-08 | 기능별 완료 상태와 검수 결과를 관리자 화면에 표시한다 |  | ✅ 통과 | 6건 |  |
| F-M14-09 | 서비스 상태·API 사용량·배포 버전을 표시한다 |  | ✅ 통과 | 4건 |  |
| F-M14-10 | 검색·발음·가사·안무·캐릭터·광고 설정을 관리자 화면에서 관리한다 |  | ✅ 통과 | 12건 |  |
| F-M14-11 | 운영자가 열려 있는 룸을 확인·종료하고 룸 제한 값을 관리한다 |  | ✅ 통과 | 3건 |  |
| F-M14-12 | 검수 엔진: 운영자가 나라별로 채널을 등록하면 새 영상을 하루 한 번 공식 API로 가져오고, YouTube가 표시한 퍼가기 금지·지역 제한을 나라별로 적용하며, 그 나라의 실제 플레이어(손님 또는 운영자 기기)가 재생한 영상만 검수 완료로 올린다. 삭제·비공개 영상은 빼고, 나라별 국기와 검수 완료·미검수·거부 수를 보여준다 |  | ✅ 통과 | 9건 |  |

### M15 광고·수익화

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M15-01 | 관리자가 광고 영역과 자체 홍보 문구를 관리한다 |  | ✅ 통과 | 5건 |  |
| F-M15-02 | 광고는 플레이어와 조작 버튼을 가리지 않는다 | 보안 | ✅ 통과 | 3건 |  |
| F-M15-03 | 광고 제공자가 없어도 서비스가 정상 동작한다 | 핵심 | ✅ 통과 | 3건 |  |
| F-M15-04 | 외부 광고 제공자는 설정된 경우에만 불러온다 |  | ✅ 통과 | 2건 |  |

### M16 자동 검수·테스트

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M16-01 | 기능 등록부와 테스트를 연결해 회귀 테스트 범위를 관리한다 |  | ✅ 통과 | 10건 |  |
| F-M16-02 | 검수 결과를 통과·실패·미실행·외부 서비스 설정 필요·실기기 검사 필요로 구분한다 |  | ✅ 통과 | 11건 |  |
| F-M16-03 | 실패 시 오류 메시지·재현 방법·첨부·시각·코드 버전을 기록한다 |  | ✅ 통과 | 2건 |  |
| F-M16-04 | 주요 기능 실패·보안 문제·필수 설정 누락 시 배포를 차단한다 | 핵심 | ✅ 통과 | 16건 |  |
| F-M16-05 | 실기기 검사 항목을 따로 추적한다 |  | ✅ 통과 | 4건 |  |
| F-M16-06 | 휴대폰·태블릿·PC·TV 화면 크기에서 화면 검사를 한다 |  | ❌ 실패 | 107건 |  |

### M17 사용자 설정·즐겨찾기·최근 기록

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M17-01 | 가입 없이 설정을 브라우저에 저장한다 |  | ✅ 통과 | 6건 |  |
| F-M17-02 | 즐겨찾기 |  | ✅ 통과 | 6건 |  |
| F-M17-03 | 최근 재생·최근 검색 |  | ✅ 통과 | 6건 |  |
| F-M17-04 | 설정을 초기화할 수 있다 |  | ✅ 통과 | 1건 |  |
| F-M17-05 | 저장된 데이터가 손상돼도 앱이 정상 동작한다 |  | ✅ 통과 | 2건 |  |

### M18 오류 로그·성능·보안

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M18-01 | 브라우저 오류를 개인정보·비밀값 없이 운영자에게 보고한다 | 보안 | ✅ 통과 | 6건 |  |
| F-M18-02 | 앱이 시작되지 못한 경우를 감지해 사용자에게 알리고 기록한다 |  | ✅ 통과 | 2건 |  |
| F-M18-03 | 서버에 연결할 수 없어도 화면을 띄우고 상태를 알린다 |  | ✅ 통과 | 2건 |  |
| F-M18-04 | 보안 헤더(콘텐츠 보안 정책 등)를 적용한다 | 보안 | ✅ 통과 | 2건 |  |
| F-M18-05 | 요청 횟수를 제한한다 | 보안 | ✅ 통과 | 6건 |  |
| F-M18-06 | API 입력을 검증한다 | 보안 | ✅ 통과 | 8건 |  |
| F-M18-07 | API 키와 관리자 비밀번호는 환경변수로만 관리하고 저장소에 넣지 않는다 | 핵심·보안 | ✅ 통과 | 5건 |  |
| F-M18-08 | 첫 화면에 필요한 프로그램 용량을 기준 이하로 유지한다 |  | ✅ 통과 | 1건 |  |

### M19 배포·업데이트·버전

| 번호 | 기능 | 구분 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- | --- |
| F-M19-01 | 상태 확인·버전 API | 핵심 | ✅ 통과 | 5건 |  |
| F-M19-02 | 사용자·관리자 화면에 버전을 표시한다 |  | ✅ 통과 | 2건 |  |
| F-M19-03 | 없는 주소는 안내 화면(404)으로 처리한다 |  | ✅ 통과 | 1건 |  |
| F-M19-04 | 운영 환경에서 필수 설정이 없으면 시작하지 않는다 | 핵심·보안 | ✅ 통과 | 9건 |  |
| F-M19-05 | 데이터베이스 구조 변경을 자동 적용한다 |  | ✅ 통과 | 2건 |  |
| F-M19-06 | 컨테이너·자동 빌드 구성을 제공한다 |  | ✅ 통과 | 18건 |  |

## 8. 사용자 시나리오 (작업지시서 19.3)

| 번호 | 시나리오 | 판정 | 연결된 테스트 | 비고 |
| --- | --- | --- | --- | --- |
| S01 | 첫 접속 | ✅ 통과 | 1건 |  |
| S02 | 언어 자동 설정 | ✅ 통과 | 2건 |  |
| S03 | 노래 검색 | ✅ 통과 | 1건 |  |
| S04 | 검색 결과 표시 | ✅ 통과 | 1건 |  |
| S05 | 예약 추가 | ✅ 통과 | 1건 |  |
| S06 | 예약 순서 변경 | ✅ 통과 | 1건 |  |
| S07 | 재생 시작 | ✅ 통과 | 1건 |  |
| S08 | 다음 곡 재생 | ✅ 통과 | 2건 |  |
| S09 | 가사 표시 설정 | ✅ 통과 | 1건 |  |
| S10 | 발음 가사 전환 | ✅ 통과 | 1건 |  |
| S11 | TV 룸 생성 | ✅ 통과 | 1건 |  |
| S12 | QR 리모컨 연결 | ✅ 통과 | 1건 |  |
| S13 | 여러 사용자 동시 예약 | ✅ 통과 | 1건 |  |
| S14 | 스킨 변경 | ✅ 통과 | 1건 |  |
| S15 | 댄스 코치 실행 | ✅ 통과 | 1건 |  |
| S16 | 난이도 변경 | ✅ 통과 | 1건 |  |
| S17 | 캐릭터 변경 | ✅ 통과 | 1건 |  |
| S18 | 관리자 로그인 | ✅ 통과 | 1건 |  |
| S19 | 관리자 설정 변경 | ✅ 통과 | 1건 |  |
| S20 | 오류 발생 후 복구 | ✅ 통과 | 6건 |  |

## 9. 외부 서비스 설정이 필요한 항목

아래 항목은 외부 계정·계약이 있어야 확인할 수 있습니다. 준비되기 전에는 완료로 표시하지 않습니다.

| 번호 | 항목 | 판정 | 필요한 것 |
| --- | --- | --- | --- |
| X-M02-01 | 실제 YouTube Data API로 검색 결과를 받아온다 | 🔑 외부 서비스 설정 필요 | YouTube Data API v3 키 (Google Cloud 계정) |
| X-M02-02 | 실제 서비스 규모에 맞는 YouTube API 할당량 확보 | 🔑 외부 서비스 설정 필요 | Google에 할당량 증설 신청 (기본 하루 10,000단위 ≈ 새 검색 약 50~100회) |
| X-M05-01 | 상용 곡 가사 제공 | 🔑 외부 서비스 설정 필요 | 가사 사용 권한 계약 (정식 가사 제공 업체) |
| X-M09-01 | 서로 다른 통신망 사이의 마이크 연결 | 🔑 외부 서비스 설정 필요 | TURN 중계 서버 (유료 또는 자체 운영) |
| X-M12-01 | 실제 곡의 안무 데이터 제공 | 🔑 외부 서비스 설정 필요 | 안무 사용 권한 확보 또는 자체 제작 데이터 |
| X-M15-01 | 외부 광고 노출 | 🔑 외부 서비스 설정 필요 | 광고 제공자 계정과 승인 |
| X-M19-01 | 실제 운영 서버 배포 | 🔑 외부 서비스 설정 필요 | 호스팅 계정·도메인·HTTPS 인증서 |

## 10. 실기기 검사가 필요한 항목

사람이 실제 기기로 확인해야 하는 항목입니다. 절차는 `docs/DEVICE_TESTS.md` 에 있습니다.

| 번호 | 항목 | 판정 | 기록 |
| --- | --- | --- | --- |
| D-M03-01 | 휴대폰에서 실제 YouTube 영상 재생 | 📱 실기기 검사 필요 |  |
| D-M03-02 | 자동 재생 차단 동작 (iOS Safari, Android Chrome) | 📱 실기기 검사 필요 |  |
| D-M03-03 | 지역 제한·임베드 금지 영상 처리 | 📱 실기기 검사 필요 |  |
| D-M03-04 | 작은 휴대폰에서 영상 고정과 안내 버튼 | 📱 실기기 검사 필요 |  |
| D-M03-05 | 재생이 막힌 실제 영상의 표시와 대체 영상 | 📱 실기기 검사 필요 |  |
| D-M03-06 | YouTube에서 부른 뒤 돌아와 다음 곡 이어 부르기 | 📱 실기기 검사 필요 |  |
| D-M04-01 | 새로 고침 후 이어 부르기 | 📱 실기기 검사 필요 |  |
| D-M05-01 | 실제 재생에 맞춘 가사 싱크 | 📱 실기기 검사 필요 |  |
| D-M06-01 | 실제 기기 글꼴로 발음 가사 표시 | 📱 실기기 검사 필요 |  |
| D-M07-01 | 스마트TV 브라우저에서 TV 모드 표시 | 📱 실기기 검사 필요 |  |
| D-M07-02 | TV 리모컨 방향키 조작 | 📱 실기기 검사 필요 |  |
| D-M07-03 | 휴대폰 카메라로 QR 접속 | 📱 실기기 검사 필요 |  |
| D-M07-04 | HDMI·화면 미러링 연결 | 📱 실기기 검사 필요 |  |
| D-M07-05 | TV에서 확인 버튼으로 시작해 소리와 함께 재생 | 📱 실기기 검사 필요 |  |
| D-M08-01 | 여러 대의 휴대폰 동시 참여 | 📱 실기기 검사 필요 |  |
| D-M08-02 | 휴대폰 화면이 꺼졌다 켜진 뒤 다시 연결 | 📱 실기기 검사 필요 |  |
| D-M09-01 | 휴대폰 마이크 실제 지연 시간 | 📱 실기기 검사 필요 |  |
| D-M09-02 | 하울링 발생 여부 | 📱 실기기 검사 필요 |  |
| D-M10-01 | 차량 블루투스로 소리 출력 | 📱 실기기 검사 필요 |  |
| D-M10-02 | 잠금 화면·백그라운드 재생 제한 | 📱 실기기 검사 필요 |  |
| D-M12-01 | 카메라 동작 분석 (실제 카메라) | 📱 실기기 검사 필요 |  |
| D-M13-01 | 저사양 휴대폰에서 3D 캐릭터 성능 | 📱 실기기 검사 필요 |  |
| D-M01-01 | 번역 문구와 오른쪽→왼쪽 화면 (원어민 확인) | 📱 실기기 검사 필요 |  |
| D-M19-01 | Windows PC에서 설치·빌드·실행 | ✅ 통과 | 2026-12-13 · Windows PC (Node.js 26.14, pnpm, Chrome) · 운영자 (사용자 PC에서 직접 확인) · pnpm install → pnpm build → pnpm start 후 화면 접속, 노래 검색(결과 20개), 일반 영상 재생까지 확인. 수정 전에는 'build web failed (exit null)'로 빌드가 멈췄음. |
| D-M02-01 | 휴대폰 키보드로 검색어 자동완성 | 📱 실기기 검사 필요 |  |
| D-M11-01 | 태블릿 가로·세로 화면 | 📱 실기기 검사 필요 |  |

## 11. 기능 번호와 연결되지 않은 테스트

기능 번호 없이 실행된 테스트: 109건

| 파일 | 테스트 | 결과 |
| --- | --- | --- |
| tests/integration/dance.test.ts | M12 dance coach API › stores nothing without confirmed rights or with an invalid document | passed |
| tests/integration/dance.test.ts | M12 dance coach API › a video has one choreography | passed |
| tests/integration/dance.test.ts | M12 dance coach API › the operator can switch practice moves off, switch single videos off, and switch the whole feature off | passed |
| tests/integration/dance.test.ts | M12 dance coach API › operator routes need a signed-in operator | passed |
| tests/integration/lyrics.test.ts | M05 lyrics: only words the service may show › the songs of the sample catalog that are traditional get their lyrics from a search result | passed |
| tests/integration/lyrics.test.ts | M05 lyrics: only words the service may show › Japanese lyrics state the readings the songwriter chose; other languages keep 《 》 as written | passed |
| tests/integration/lyrics.test.ts | M05 lyrics: only words the service may show › a built-in song can be bound to a video whose title does not name it, and the built-in songs can be switched off | passed |
| tests/integration/lyrics.test.ts | M05 lyrics: only words the service may show › answers wrong input with a clear error instead of failing | passed |
| tests/integration/lyrics.test.ts | M05 lyrics: the place where a licensed lyrics provider is connected › the operator can switch the provider off; its lyrics are gone at once | passed |
| tests/integration/lyrics.test.ts | M05 lyrics: the place where a licensed lyrics provider is connected › refuses a provider with an id that cannot be used in logs and ids | passed |
| tests/integration/lyrics.test.ts | M06 pronunciation lyrics through the API › changing registered lyrics makes a new conversion | passed |
| tests/integration/lyrics.test.ts | M06 pronunciation lyrics through the API › refuses new suggestions while too many wait for a decision | passed |
| tests/integration/lyrics.test.ts | M06 pronunciation lyrics through the API › only the operator can convert free text; visitors can only read registered lyrics | passed |
| tests/integration/search.test.ts | M02 search API with the sample catalog › can be switched off by the operator without affecting "add by link" | passed |
| packages/advertising/src/advertising.test.ts | M15 house promotions › the items of a slot take turns | passed |
| packages/advertising/src/advertising.test.ts | M15 house promotions › the built-in promotions name slots that exist | passed |
| packages/dance-coach/src/rig-motion.test.ts | common rig › keeps every bone at its length in every pose, for different bodies | passed |
| packages/dance-coach/src/rig-motion.test.ts | common rig › stands on the floor: the lower foot is at foot height, a jump lifts it | passed |
| packages/dance-coach/src/rig-motion.test.ts | common rig › has its left side at +x and raises an arm sideways | passed |
| packages/dance-coach/src/rig-motion.test.ts | common rig › pulls values back into their limits | passed |
| packages/dance-coach/src/rig-motion.test.ts | common rig › mirrors: twice is the original, and the mirrored pose is the mirror picture | passed |
| packages/dance-coach/src/rig-motion.test.ts | move library › has an idle move and six families at three levels | passed |
| packages/dance-coach/src/rig-motion.test.ts | move library › contains only valid keyframes | passed |
| packages/dance-coach/src/rig-motion.test.ts | move library › level 1 stays on the spot; level 3 uses the whole body | passed |
| packages/dance-coach/src/rig-motion.test.ts | move library › gets harder inside every family | passed |
| packages/dance-coach/src/rig-motion.test.ts | move library › brings the hands together for a clap and for the heart | passed |
| packages/dance-coach/src/rig-motion.test.ts | move library › reads move references | passed |
| packages/dance-coach/src/rig-motion.test.ts | tracks › reaches a pose on its beat and holds the previous one before a snap | passed |
| packages/dance-coach/src/rig-motion.test.ts | tracks › mirrors a move and keeps turning after a spin | passed |
| packages/dance-coach/src/rig-motion.test.ts | tracks › moves the knees on the beat (groove) without leaving the limits | passed |
| packages/dance-coach/src/rig-motion.test.ts | practice routine › uses only moves of the library, four bars per part | passed |
| packages/dance-coach/src/rig-motion.test.ts | practice routine › tells which part, move and count a beat of the song is in | passed |
| packages/dance-coach/src/song.test.ts | choreography document › accepts a valid document | passed |
| packages/dance-coach/src/song.test.ts | choreography document › lists every problem with its place | passed |
| packages/dance-coach/src/song.test.ts | choreography document › rejects overlapping parts and things that are not documents | passed |
| packages/dance-coach/src/song.test.ts | choreography document › counts as full from 90 % of the song on | passed |
| packages/dance-coach/src/song.test.ts | choreography document › becomes a timeline with waiting in the gaps | passed |
| packages/dance-coach/src/song.test.ts | tempo › converts between seconds and beats | passed |
| packages/dance-coach/src/song.test.ts | tempo › changes the tempo without making the dance jump, and nudges the beat | passed |
| packages/dance-coach/src/song.test.ts | tempo › starts a new count after a pause | passed |
| packages/dance-coach/src/song.test.ts | tempo › carries the position of the video on between two readings | passed |
| packages/dance-coach/src/song.test.ts | practice › does not count waiting in a gap as practice | passed |
| packages/lyrics/src/api.test.ts | reading the lyrics answer of the server › keeps a well-formed answer as it is | passed |
| packages/lyrics/src/api.test.ts | reading the lyrics answer of the server › readings are kept only where they can be drawn above the words | passed |
| packages/lyrics/src/api.test.ts | reading the lyrics answer of the server › missing details get neutral values and unknown scripts are not offered | passed |
| packages/lyrics/src/lyrics.test.ts | readings written into the lyrics › a reading belongs to the ideographs before it, or to the marked word | passed |
| packages/lyrics/src/lyrics.test.ts | readings written into the lyrics › gives the plain words and where each reading applies | passed |
| packages/lyrics/src/lyrics.test.ts | readings written into the lyrics › leaves text without the notation alone | passed |
| packages/microphone/src/microphone.test.ts | M09 operator settings › keeps well-formed STUN addresses only and a sane number of microphones | passed |
| packages/pronunciation/src/api.test.ts | reading what a script can offer › keeps a well-formed entry | passed |
| packages/pronunciation/src/api.test.ts | reading what a script can offer › unknown details are replaced by neutral values | passed |
| packages/pronunciation/src/api.test.ts | reading converted lyrics › keeps a well-formed answer | passed |
| packages/pronunciation/src/api.test.ts | reading converted lyrics › an answer for other lyrics, another script or another number of lines is ignored as a whole | passed |
| packages/pronunciation/src/api.test.ts | reading converted lyrics › missing details of a line get neutral values | passed |
| packages/pronunciation/src/engine.test.ts | lines that mix scripts › converts each part with the converter of its own language | passed |
| packages/pronunciation/src/engine.test.ts | lines that mix scripts › reports how much of a line was converted and which words were guessed | passed |
| packages/pronunciation/src/engine.test.ts | lines that mix scripts › Korean words in Korean lyrics shown in Hangul need no conversion | passed |
| packages/pronunciation/src/engine.test.ts | loading › loads only the dictionaries the lyrics need | passed |
| packages/pronunciation/src/engine.test.ts | readings stated by the lyrics › replace the dictionary reading of exactly those characters | passed |
| packages/pronunciation/src/engine.test.ts | readings stated by the lyrics › a reading for part of a word keeps the rest of the word, and one over several words joins them | passed |
| packages/pronunciation/src/english.test.ts | guessing words that are not in the dictionary › blackpink → B L AE K P IH NG K | passed |
| packages/pronunciation/src/english.test.ts | guessing words that are not in the dictionary › time → T AY M | passed |
| packages/pronunciation/src/english.test.ts | guessing words that are not in the dictionary › luv → L AH V | passed |
| packages/pronunciation/src/english.test.ts | guessing words that are not in the dictionary › sky → S K AY | passed |
| packages/pronunciation/src/english.test.ts | guessing words that are not in the dictionary › phone → F OW N | passed |
| packages/pronunciation/src/english.test.ts | guessing words that are not in the dictionary › gives up on words without a vowel | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › さくら → sakura / 사쿠라 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › やよい → yayoi / 야요이 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › ふるさと → furusato / 후루사토 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › とうきょう → toukyou / 토우쿄우 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › トーキョー → tookyoo / 토오쿄오 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › ラーメン → raamen / 라아멘 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › きっと → kitto / 킷토 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › ずっと → zutto / 즛토 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › まっちゃ → matcha / 맛차 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › がっこう → gakkou / 갓코우 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › さんぽ → sanpo / 삼포 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › げんき → genki / 겡키 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › おんな → onna / 온나 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › こんや → kon'ya / 콘야 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › にゃんこ → nyanko / 냥코 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › ちゅうい → chuui / 추우이 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › りょうり → ryouri / 료우리 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › チェック → chekku / 쳇쿠 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › ファイト → faito / 파이토 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › ウィンク → winku / 윙쿠 | passed |
| packages/pronunciation/src/japanese.test.ts | kana → Latin letters and Hangul › つづく → tsuzuku / 츠즈쿠 | passed |
| packages/pronunciation/src/japanese.test.ts | operator corrections and unreadable words › a word the dictionary cannot read stays as written and is reported | passed |
| packages/queue/src/queue.test.ts | M04 revisions › every accepted change increases the revision by one; rejected or empty commands do not | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › searches embeddable videos, then loads their details in the same order | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › lists a channel's most viewed videos over two pages, most viewed first, without filtering by embedding | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › asks for one page only when the channel has no more videos or fewer are wanted | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › reads a channel's newest uploads through its uploads playlist: three cheap calls for 50 videos | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › omits the region for countries the API does not know and retries without it when rejected | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › loads video details in batches of 50 and ignores malformed ids | passed |
| packages/search/src/providers.test.ts | M02 YouTube provider: requests › reads the music chart of a country; a missing chart is an empty list | passed |
| packages/search/src/providers.test.ts | M02 sample provider (development and tests) › has a valid catalog: unique 11-character ids, no real karaoke brand names | passed |
| packages/search/src/providers.test.ts | M02 sample provider (development and tests) › finds songs by title, by performer and by both | passed |
| packages/search/src/providers.test.ts | M02 sample provider (development and tests) › answers details, popular lists and reports quota units like the real API | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / video › parses video ids from common YouTube link shapes | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / video › rejects non-YouTube links and malformed ids | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / video › derives thumbnails from the id only | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / video › formats durations | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / video › applies defaults and rejects invalid videos | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / text + errors › normalizes text across scripts | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / text + errors › round-trips AppError through JSON | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / plain guards match the server schemas › video ids | passed |
| packages/shared-types/src/shared-types.test.ts | shared-types / plain guards match the server schemas › country codes and language tags | passed |
| packages/ui/src/ui.test.ts | ui / cn › joins truthy class names | passed |

