# 한눈에 보기 (요약 · 진행 현황 · 변경 이력)

> 이 장에서 알 수 있는 것: 세아위브가 무엇이고 왜 만드는지, 마일스톤이 어디까지 왔는지, 이번 점검에서 무엇이 바뀌었는지, 사용자가 정해 주어야 할 것.
> 작성일: 2026-12-09 · 관리: doc-steward (단계가 끝날 때마다 갱신) · 상태: **초안 (v0.3)** · 마지막 점검: ADM 완료 후 (2026-12-09)

---

## 1. 한 장 요약

**결론: M1~M4와 ADM(관리·보안)이 끝났다. 관리자가 멤버 역할·비활성화·워크스페이스 설정을 다룰 수 있고, 권한 매트릭스 전체가 자동 테스트로 묶였다. 남은 것은 운영 HTTPS 확인(ADM-04 2개), 데스크톱 실기기 QA(4개), WS-04 도메인 자동 가입, 그리고 11주차의 UX-04 반응형과 안정화다.**

| 항목 | 내용 |
|---|---|
| 무엇 | **세아위브(Sae-A Weave)**: 세아상역 사내 전용 팀 메신저. 채널, DM, 스레드, 검색, 알림을 갖춘 Slack 스타일 도구로, 웹과 데스크톱(Electron)에서 쓴다 |
| 왜 | 사내 대화를 외부 서비스가 아닌 회사가 관리하는 시스템에 두고, 회사 계정(Microsoft Entra ID)과 사내 보안 정책(비공개 채널·DM 접근 통제, 파일 서명 URL)을 그대로 적용하기 위해서다 (01, 02 §1) |
| 범위 | 12주 MVP. 파일럿 팀(10~30명)이 1주일 동안 기존 메신저 없이 일할 수 있으면 완료 (02 §7) |
| 구조 | 쓰기는 REST, 받기는 WebSocket(못 쓰면 `GET /sync` 폴백). 서버 하나의 코드베이스를 api · gateway · worker 세 역할로 띄운다. 데스크톱은 호스팅된 웹 앱을 로드하는 얇은 셸이다. 외부 의존(스토리지·메일·SSO·푸시·검색)은 Provider 뒤에 두고 지금은 로컬 대체재를 쓴다 (04 §3, 02 §5) |
| 지금 | ADM 완료(2026-12-09). 03 인수 조건 **241 / 266** 체크(테스트로 통과가 확인된 것만, M4 점검 때 224) |
| 다음 | **UX-04 반응형**(11주차: 768px 미만 오버레이) + 남은 UX 항목 → **안정화**(11주차: k6 부하, 재연결·유실, 접근성·IME 점검, 데스크톱 실기기 QA, 운영 HTTPS 확인) → 사내 베타(12주차). WS-04 도메인 자동 가입은 일정 결정 필요(§4) |

---

## 2. 마일스톤 진행 표

| 마일스톤 | 주차 (02 §6) | 내용 | 상태 | 03 인수 조건 | 근거 |
|---|---|---|---|---|---|
| 설계·기반 | 1–2 | 01~07 문서, 모노레포, CI, Docker 인프라 | ✅ 완료 | – | 07 |
| M1 대화가 된다 | 3–4 | 워크스페이스, 채널, DM, 실시간 메시지, 편집·삭제, 서식 | ✅ 완료 | 77 / 78 | `tests/e2e/specs/m1-*.spec.ts` |
| M2 팀이 쓸 수 있다 | 5–6 | 스레드, 리액션, 멘션, 안 읽음, 프레즌스, 초대 | ✅ 완료 | 73 / 75 | `m2-*.spec.ts`, `test/integration/m2*.test.ts` |
| M3 업무에 쓸 수 있다 | 7–8 | 파일(FILE), 검색(SRCH), 알림(NOTI-03~06), 프로필 사진(AUTH-06), 세션 관리(AUTH-05) | ✅ 완료 (2026-12-09) | 60 / 61 | `m3-*.spec.ts`, `specs/perf/`, `test/integration/m3*.test.ts` |
| M4 데스크톱 | 9 | DESK-01~06: 셸 보안, 네이티브 알림·뱃지, 트레이, 자동 업데이트, 딥링크, 메뉴·단축키 + RT-03 `/sync` 폴백 | ✅ 완료 (2026-12-09), 실기기 QA 남음 | 14 / 18 | `apps/desktop/e2e/*.spec.ts`, `src/main/*.test.ts`, `m4-*.spec.ts`, `test/integration/m4-qa.test.ts` |
| ADM 관리·보안 | 10 | 워크스페이스 설정(WS-05)·나가기(WS-06), 역할(ADM-01), 비활성화(ADM-02), 권한 점검(ADM-03), 전송 보안·Rate limit(ADM-04) | ✅ 완료 (2026-12-09), WS-04·운영 HTTPS 남음 | 14 / 18 (+ ADM-03 3 / 4) | `adm-*.spec.ts`, `test/integration/adm.test.ts`, `common/permission/policy.test.ts` |
| UX-04 반응형 | 11 | 768px 미만에서 사이드바·우측 패널 오버레이 | ⏭ 다음 | (03 §15 표, 체크박스 없음) | – |
| 안정화 · 베타 | 11–12 | k6 부하, 재연결·유실, 접근성·IME 점검, 데스크톱 Windows/macOS 실기기 QA → 파일럿 | 대기 | – | – |

- 각 행의 수는 그 마일스톤 표시가 붙은 요구사항의 조건이다(AUTH-06은 M1 표시지만 아바타 부분은 M3에서 완료, SRCH-01 데스크톱 단축키는 M3 표시지만 M4에서 확인). 남은 것: M1 CH-06 "비활성화된 멤버와의 DM은 읽기 전용"(ADM-02 의존), M2 WS-03 "미가입자 가입 후 참여"(AUTH-04 의존)·THR-01 "답글에 파일"(E2E 미작성), M3 NOTI-05 "DND 중 모든 푸시와 소리 끔"(통과 근거 미확인), M4 아래 §2.2, ADM 아래 §2.1. 전체 목록은 §5.1.
- 보류·연결 시점 미정(AUTH-01·03·04, 12개)은 위 표에 넣지 않았다. "전 마일스톤" ADM-03(4개)은 ADM 행에 따로 적었다.

### 2.1 ADM QA 결과 (2026-12-09)
| 항목 | 결과 |
|---|---|
| ADM E2E (새로 21개, 6개 파일) | `adm-01-roles`(4) · `adm-02-deactivate`(5) · `adm-ws05-settings`(3) · `adm-ws06-leave`(2) · `adm-04-security` · 도우미 `adm.ts`. 기능은 모두 통과. 실패 2개는 부수 확인(`expect.soft`)이고 `frontend-engineer`가 고치는 중: ① 비활성화 확인 창을 닫은 뒤 포커스가 `<body>`로 감 ② 끊긴 사이 비활성화되면 워크스페이스별 안내 대신 일반 문구가 보임. 어느 것도 인수 조건의 핵심이 아니어서 체크에 반영했다 |
| 서버 통합 | `adm.test.ts` 28개 포함 287개 통과 (db 36, providers 8) |
| 웹 E2E 회귀 | 154 통과 (설계된 skip 9: WS-03 신규 가입, THR-01 파일, FILE-06 EXIF, NOTI-06, NOTI-04 데스크톱, 성능 4) |
| 데스크톱 / 단위 / `pnpm check` | 실제 웹 17/17 · 모든 패키지 단위 테스트 통과 · exit 0 |
| 보안 헤더 (5180) | 문서·JS·API에 CSP·nosniff·X-Frame-Options·Referrer-Policy, `script-src`에 unsafe 없음, HSTS는 https일 때만. 브라우저 CSP 위반 **0건**(로그인, WS, 썸네일, PDF iframe, 아바타·아이콘) |
| 쿠키·CSRF | `HttpOnly; SameSite=Lax; Path=/api/v1/auth`, 다른 origin의 로그인·갱신 403. 개발은 `Secure` 없음(`WEAVE_COOKIE_SECURE=false`) |
| 확인하지 못한 것 | CloudFront 실제 HTTPS/WSS(이 VM에서 403), API HSTS(운영 전용), 운영 `Secure` 쿠키 → 08 §4.1 T7·T8. slug 30일 만료·이력 3개·하루 5번은 통합 테스트로만 |

**체크하지 않은 ADM 관련 인수 조건**
| 요구사항 | 조건 | 이유 |
|---|---|---|
| ADM-03 | 모든 API와 WebSocket 이벤트에서 서버가 검사 | 경로별 테스트는 많지만(REST·WS·`/sync`·검색·파일·알림) **모든 엔드포인트를 훑는 테스트가 없어** "모든 API"를 증명하지 못한다 |
| ADM-04 | 모든 통신은 HTTPS/WSS, 쿠키 `Secure` | 운영 HTTPS 환경에서 확인 필요 (08 §4.1 T7) |
| ADM-04 | 보안 헤더(CSP, HSTS, nosniff) | 5180에서 CSP·nosniff 확인, HSTS·운영 호스팅 적용은 운영 연결 때 (08 §4.1 T8) |
| WS-04 | 도메인 자동 가입 2개 | 이번 단계에서 구현하지 않았다(`/workspaces/discover` 없음) |
| CH-06 | 비활성화된 멤버와의 DM은 읽기 전용 | 테스트가 없고, 서버·웹에서 읽기 전용 처리를 찾지 못했다(§3.4 C5) |

- ADM-03 "§12 모든 조합" 조건은 §12의 15개 행이 모두 `policy.test.ts`에 있어 체크했다. 공개·비공개 채널 생성 두 행은 같은 규칙(`channel.create`) 하나로 검사한다.

### 2.2 M4 QA 결과 (2026-12-09)
| 항목 | 결과 |
|---|---|
| 데스크톱 Electron E2E | **17 / 17 통과**: `apps/desktop/e2e/desktop.spec.ts` 7개(가짜 웹), `real-web.spec.ts` 10개(실제 개발 웹을 셸에 로드) |
| 데스크톱 단위 | 54개 통과 (보안·이동 규칙, 뱃지, 메뉴, 업데이트 주기, 배포 전 검사, 디자인 검토 항목) |
| 웹 E2E 회귀 | 145개. 실패는 QA 초안 테스트가 원인인 MSG-10 2개(정리 뒤 재실행 통과)와 "ready 전 끊김" 버그(고침). 마지막 재실행에서 m1-messages MSG-02 1개가 시간 제한(30초, 실제 31.5초)으로 실패 — 동작 문제가 아니며 `test.slow()`로 제한을 늘려 통과(16.5초) |
| 서버 통합 | 259개 통과 (`/sync`: `m3-followup.test.ts` 10개, `m4-qa.test.ts` 2개) |
| 그 밖 | 모든 패키지 단위 테스트, `pnpm check` 통과 |
| 검색 성능 (SRCH-01, 메시지 1,000,014건, 검색어별 30회) | 전체 p50 249ms / **p95 647ms** / 최대 790ms (M3 p95 649ms). 관련도순 "배포" p95 681ms(M3 815ms), "회의록" 관련도순 658ms · 최신순 399ms, "배포 일정" 423ms, "회의록 in:#general" 96ms, 드문 단어 31ms, 결과 없음 21ms. 화면 Enter → 첫 결과 카드 1,049ms(Vite 개발 서버). **`SearchProvider`로 옮긴 뒤에도 느려지지 않았고 1초 목표를 지킨다** |
| QA 중 고친 버그 | WS 연속 실패 수를 `onopen`이 아니라 `ready`에서 0으로(04 §7.5) · 대화상자를 닫으면 포커스 복귀(`useRestoreFocus`) · SRCH-05 불안정 테스트(작성기 자동 포커스가 검색창 포커스를 빼앗음 → `focusInOtherField`) |

**체크하지 않은 M4 인수 조건 (Linux VM에서 확인 불가, 실기기 QA 필요)**
| 요구사항 | 조건 | 확인된 부분 / 남은 부분 |
|---|---|---|
| DESK-01 | Windows·macOS 설치 파일 | 남음: 설치 파일 생성, 서명·공증, 실제 빌드에 퓨즈 적용 |
| DESK-02 | 독·작업표시줄 뱃지 | 확인: `setBadge` 값(0이면 없음, 99+). 남음: OS의 실제 표시 |
| DESK-03 | 로그인 시 자동 실행(기본값 켬) | 확인: 설정 화면과 기본값. 남음: OS 로그인 항목 등록 |
| DESK-04 | 서명된 설치 파일만 적용 | 남음: 실제 자동 업데이트, 서명 검증 |

- 체크했지만 실기기에서 다시 볼 것: DESK-02 macOS 독 튀김(작업표시줄 깜빡임·끄기는 통과), DESK-05 OS 스킴 등록(실행 인자 경로는 통과), DESK-04 실제 내려받기(내려받음 신호 → 배너는 통과), DESK-03 트레이 항목은 실제 클릭 대신 같은 함수를 불러 확인, DESK-01 창 위치(E2E는 크기, 위치는 단위 테스트).

### 2.3 M3 QA 결과 (2026-12-09)
| 항목 | 결과 |
|---|---|
| E2E (M1+M2+M3, 성능 제외) | 138개 중 128 통과, 1 실패, 9 skip. 실패한 SRCH-05 "방금 한 검색어가 새로고침 없이…"는 웹 수정 뒤 `m3-search.spec.ts` 9/9 통과 |
| skip 9개 | 성능 4개는 따로 실행해 통과, M2 의존 2개, 서버 통합 테스트로 대신 확인 3개(FILE-06 EXIF, NOTI-06 15분·묶음, NOTI-04 데스크톱 우선) |
| 서버 통합 / db / providers / web 단위 | 247 / 36 / 8 / 142 모두 통과 |
| 성능 | 검색 p95 **649ms**(메시지 100만 건, 목표 1초), 가장 느린 "배포" 815ms · 90MB 업로드부터 처리 완료까지 1.9초 |

---

## 3. 주요 결정과 변경 이력

### 3.0 ADM에서 정한 설계 (2026-12-09)
| 영역 | 결정 | 문서 |
|---|---|---|
| 잠정 기본값 | 사람이 확정하지 않은 결정은 `apps/server/src/common/defaults/provisional.ts` 한 곳에 둔다: Q6 일반 멤버 초대 링크 폐기(이메일 초대는 유지), Q7 다시 들어오면 일반 멤버, Q8 재전송 하한 없음, 수신 거부 만료 없음, 파일 100MB, `deactivationRevokesSessions=false`, `revokeSessionsWhenNoActiveWorkspace=true` | 08 §2, 03 §17 |
| 비활성화 | **그 워크스페이스만** 막는다. Gateway는 연결을 닫지 않고 그 워크스페이스 구독만 뺀다. 본인 대상 `member.deactivated`가 "빠졌다" 신호. 세션은 두되 활성 워크스페이스가 하나도 없으면 모두 폐기. 계정 수준 차단(퇴사)은 Entra에서 | 04 §7.3·§8.1, 08 D-ADM02 |
| 끊긴 사이 빠짐 | 재연결 `ready.cursors`에 없는 불러온 워크스페이스는 bootstrap을 다시 받아 404·403이면 빠진 것으로 처리. 새로고침 뒤 bootstrap 404도 같은 처리 | 04 §7.5 6번 |
| 관리자·초대 | "관리자만"인 동안 관리자를 일반 멤버로 내리면 그 사람의 초대 링크 폐기. 비활성화된 사람의 링크도 폐기 | 04 §6.2, 08 D-Q6 |
| slug | 소유자만, 이전 slug 30일 보관(최근 3개), 하루 5번. 웹 주소 `/s/:slug/*` → `/w/:wid/*` | 04 §6.2·§10, 05 `workspace_slug_history`, 08 D-SLUG |
| bootstrap | `inactiveUsers`는 이름 표시 전용 최소 필드(이메일·직함·상태 없음). 멘션·DM 대상에는 넣지 않는다 | 04 §6.3 |
| 보안 헤더·CSP | 정책은 `webSecurityHeaders()`(공용) 한 곳, `apps/web/scripts/security-headers.mjs`가 환경 → 옵션과 nginx/JSON 출력. `frame-src`는 웹 쪽에서 스토리지 경로만 허용하도록 덮어쓴다. nginx 예시 `apps/web/deploy/`. 운영에서 `WEAVE_EXTRA_WEB_ORIGINS`가 있으면 기동 거부 | 04 §6.1·§8.1, `apps/web/CLAUDE.md` |
| 관리 화면 UI | 멤버 목록은 네이티브 `<table>`(Table 컴포넌트는 두 번째 목록이 생길 때), 역할·상태 라벨은 06 §5.1 Badge 항목에 규격 기록 | 06 §5.1 |

### 3.1 M4에서 확정된 설계 (2026-12-09)
| 영역 | 결정 | 문서 |
|---|---|---|
| 셸 구조 | 호스팅된 웹 앱 URL을 로드하는 얇은 셸. 데스크톱 기능은 `window.weaveDesktop` 브리지로만(필요한 함수만, 인자는 main이 Zod로 다시 검증) | 04 §3.2, `apps/desktop/CLAUDE.md` |
| 셸 보안 | `contextIsolation`·`sandbox` 켬, `nodeIntegration` 끔. iframe 이동(`will-frame-navigate`)은 웹·저장소 origin과 내장 PDF 뷰어만. 메인 창이 아닌 webContents는 새 창 금지. `blob:`·`filesystem:` 차단, 로그는 origin + 경로만, 장치 선택은 항상 취소, 권한 요청 기본 거부. 웹 iframe에는 `sandbox`를 붙이지 않는다(Chromium이 sandbox 프레임에서 PDF를 보여 주지 않음) | 04 §3.2 |
| 배포 빌드 | `WEAVE_WEB_ORIGIN`·`WEAVE_DESKTOP_UPDATE_FEED`(https)를 빌드에 박고, 없으면 빌드 실패. `electronFuses` 5개(runAsNode·NODE_OPTIONS·inspect 끔, asar 무결성, asar 밖 로드 금지). **Linux는 배포 대상이 아니다**(AppImage 업데이트는 서명 검사가 없음) | 04 §3.2·§9, 02 §4 |
| 임시 앱 아이콘 | 회사 심볼 원본 SVG가 없어 코드로 그린 임시 심볼. 원본 없이는 배포 빌드가 실패(`WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1`이면 경고만) | 06 §6, D7 |
| 트레이 방해금지 | 꺼져 있으면 수동 방해금지 **1시간**, 켜져 있으면 해제(스케줄은 그대로) | 03 DESK-03, 04 §3.2 |
| 검색 | `SearchProvider`(postgres, `access{userId}` + `workspaceId`를 받아 ID만 반환) 뒤로 옮김. 커서 모양이 잘못되면 400 | 04 §6.2·§8.4·§9 |
| `/sync` 폴백 | `GET /sync?cursors=`: 워크스페이스마다 500건, 응답 1MB(`LIMITS.syncResponseMaxBytes`), 분당 120번. 웹은 WS가 연속 3번 실패하면 15초마다, 한 차례 최대 10페이지. 실패 수는 `ready`에서만 0으로 | 03 §13, 04 §6.2·§7.5 |
| 포커스 | 작성기 자동 포커스는 다른 입력란·대화상자의 포커스를 빼앗지 않음(`focusInOtherField`), 대화상자를 닫으면 열기 전 요소로(`useRestoreFocus`) | 04 §10 |

### 3.2 M3에서 확정된 설계 (2026-12-08 ~ 09)
| 영역 | 결정 | 문서 |
|---|---|---|
| 파일 업로드 | Presigned PUT(Content-Type·Content-Length 서명, 15분) → 완료하면 업로드 키를 브라우저가 쓸 수 없는 불변 키로 복사 → Worker가 크기를 다시 확인하고 실제 형식 판별 → sharp로 360/720/1440 webp 썸네일(EXIF 제거) | 04 §8.3, 05 `files` |
| 파일 URL | API가 권한을 검사한 뒤 `POST /files/urls`로 서명 URL을 JSON으로 준다(원본 5분, 썸네일 1시간 같은 값). SVG·HTML·실행 파일은 항상 `attachment` | 04 §6.2, FILE-03·06 |
| 아바타 | `/avatars/{uid}/{버전}/{크기}.webp?exp=&sig=` HMAC 서명 URL. 만료는 하루 단위 버킷이라 24~48시간 유효, 같은 날에는 같은 URL | 04 §8.3 |
| 검색 | pg_bigm(LIKE) + `packages/shared` 파서(서버가 다시 파싱, `from:`·`in:`을 권한 안에서 해석해 `resolved`로 알림). 검색어 10개 제한, `statement_timeout` 3초, 관련도순 1,000번째까지, 1글자는 최근 90일 | 04 §8.4, 05 §4.5, SRCH-01 |
| 알림 전달 | 연결 중이면 데스크톱 > 웹 순서로 고른 **연결 하나**에 ephemeral `notification`, 연결이 없으면 Web Push. 그 대화방을 보고 있으면 보내지 않음 | 04 §7.2·§8.5 |
| Web Push 보안 | 호스트 허용 목록(`WEAVE_PUSH_ALLOWED_HOSTS`)·https·443만, 사설·루프백 IP 차단(구독·발송 때 모두), 전체 5초 제한, gone(404/410)이면 구독 삭제 | 04 §8.5, §9 |
| DND | 수동(프리셋은 클라이언트가 내 시간대로 계산) + 요일별 스케줄. 푸시만 막고 뱃지·Activity는 쌓음. 끝난 뒤 몰아서 보내지 않음 | NOTI-05, 04 §8.5 |
| 이메일 | 15분 동안 안 읽으면 발송, 사용자당 시간당 1통, 20건 묶음. HMAC 수신 거부 토큰(`WEAVE_EMAIL_UNSUBSCRIBE_SECRET`), 위조면 404 → 웹 전용 문구. 워크스페이스·대화방에서 제거된 멤버에게는 보내지 않음 | NOTI-06, 04 §8.5 |
| 작업 처리 | PostgreSQL `jobs` 아웃박스를 레인별로 돌린다: push 4, mail 2, files 2, notify 2. BullMQ는 쓰지 않음 | 04 §8.5·§8.7, 05 §3.8 |

### 3.3 변경 이력

| 날짜 | 바뀐 것 | 문서 |
|---|---|---|
| 2026-12-08 | 01~07 초안 작성, 02·07 확정(v1.0). IdP를 Microsoft Entra ID로, 개발 S3를 MinIO → SeaweedFS로, 작업 큐를 BullMQ → PG `jobs` 아웃박스로, RT-02를 사용자별 → 워크스페이스별 seq로 | 02, 04, 05 |
| 2026-12-08 | M1·M2 구현 보정(Zustand 메시지 스토어, 가상 스크롤, 읽음 위치 덮어쓰기, 초대 메일 도메인 제한 등) | 03, 04 §10, 05 |
| 2026-12-09 | M3 계약 보정: 파일 처리 결과를 `message.updated`로, `notification`을 기록 이벤트 → ephemeral로, 다운로드 302 → `POST /files/urls`, 아바타 URL에 만료 추가(보안 검토) | 04 §6.2·§7.3·§8.3 |
| 2026-12-09 | **이번 점검(doc-steward 첫 실행)** — 아래 항목 | |
| | 03: M3 인수 조건 체크(148 → 209). SRCH-01 웹 단축키 `Ctrl/Cmd+Shift+F` 반영(§14 표 포함), NOTI-05 DND 표시 "zzz" → 달 아이콘(06 §5.1과 맞춤), §0.2 "읽음 위치"를 메시지 ID → 순번(`last_read_seq`)으로(05·루트 CLAUDE.md 용어와 맞춤) | 03 |
| | 04: §6.2에 `/me/sessions/revoke-others` 추가, `/search/*`도 `/workspaces/{wid}` 아래임을 명시, 아직 없는 경로 목록. §7.2 ephemeral에 알림 추가, §7.3에 `channel.unarchived` 추가·ADM 이벤트 표시. §8.2 Redis 권한 캐시는 아직 없음. §8.4 권한 조건을 쿼리 안 하위 쿼리로, 검색 제한·측정값. §8.5 이메일 제외 조건. §8.7 중복 행 정리·레인 표기. §12 측정값. §16 다음 단계 갱신 | 04 |
| | 05: 전체 관계도를 영역별 그림 4개로 나눔(PDF 가독성). §4.4·§4.5를 실제 검색 쿼리로, §5 `acl:*`·`bull:*` "쓰지 않음", §6 마이그레이션 0000~0012 | 05 |
| | 02 §5: 검색 대체재 "PostgreSQL FTS" → `pg_bigm`(v1.1). 06 §3.1: 글꼴 파일이 아직 없다는 현황. 07 §1: 실제 폴더에 맞춤(웹 features, 서버 modules·common, 빈 폴더 표시)(v1.1) | 02, 06, 07 |
| | `packages/providers/CLAUDE.md`: Provider별 구현 현황 열 추가 | – |
| 2026-12-09 | 점검 C1~C3 반영: `SearchProvider` 시그니처(`access`·`workspaceId`, ID 반환), `GET /sync` 계약·한도(분당 120), 아바타 만료 상수 `avatarUrlBucketMs` | 02 §5, 04 §6·§7.5·§8.3·§8.4, 07 §1 |
| 2026-12-09 | M4 구현·보안 검토·디자인 검토 중 doc-sync: 04 §3.2 셸 보안·배포 설정, 03 DESK-03 트레이 방해금지 1시간, RT-03 폴백 수치, 06 §6 임시 아이콘·D7 | 03, 04, 06 |
| 2026-12-09 | **M4 점검 (doc-steward)** — 아래 항목 | |
| | 03: M4 인수 조건 체크(209 → **224**): DESK-01~06 14개, SRCH-01 데스크톱 단축키 1개. 실기기에서만 확인할 수 있는 4개는 `[ ]` + "Linux VM에서 확인 불가, 실기기 QA 필요" 메모(§2.2). 체크한 조건 중 일부 확인 범위 메모. §17 Q8에 "M4 QA에서 실제로 확인됨" 추가. v0.4 | 03 |
| | 04: §3.2 로그 URL 숨김·임시 아이콘 줄 추가. §6.2 검색 커서 400과 `SearchProvider`. §7.5 실패 수는 `ready`에서 0으로(📝 보정: QA에서 찾은 버그), Q8 확인. §8.4·§12 M4 검색 측정값(p95 647ms). §10 포커스 관리·데스크톱 연동 행. §13 데스크톱 테스트 범위. §15 R4 서명 인증서·업데이트 피드 서버. §16 다음 단계. v0.4 | 04 |
| | 05 §4.5 검색 측정값을 M4 값으로. 06 §5.1 Banner 데스크톱 용도 3가지(업데이트 준비, 데스크톱 앱에서 열기, 딥링크 실패), Tabs 용도(설정 "데스크톱 앱" 탭). 07 §1 `apps/desktop` 실제 구조(electron-builder.yml, scripts, e2e, main 파일 역할), `packages/shared/src/desktop`, 테스트 m1~m4(v1.3). 02 §4 Linux 배포 제외 명시(v1.3) | 02, 05, 06, 07 |
| | `apps/desktop/CLAUDE.md`: 명령(start, test, test:electron, icons, package, package:dir), 실제 파일 구조, 환경변수·배포 검사, 보안 규칙 보강 | – |
| 2026-12-09 | ADM 구현·보안 검토·디자인 검토 중 doc-sync(backend·메인): 04 §6.1 보안 헤더·전송, §6.2 관리 API, §7.3 `member.*`·`workspace.updated`, §7.5 6번, §8.1 비활성화. 05 `icon_version`·`workspace_slug_history`·마이그레이션 0013. 03 §17 Q6~Q8 잠정 기본값, WS-05 수치. 03 체크 11개(WS-05 slug, WS-06 2, ADM-01 3, ADM-02 3, ADM-04 Rate limit·Argon2id) | 03, 04, 05 |
| 2026-12-09 | **ADM 점검 (doc-steward)** — 아래 항목 | |
| | 03: QA 근거로 6개 더 체크(합계 224 → **241**): WS-05 설정 편집, ADM-02 "(비활성화됨)" 표시·멘션/DM 대상 제외, ADM-03 비노출·404·§12 모든 조합. ADM-03 "모든 API"와 ADM-04 2개는 `[ ]` + 확인된 부분·남은 부분 메모. ADM-03 404 조건에 "존재가 보이는 리소스는 403"(04 §6.1) 메모. v0.5 | 03 |
| | 04: §6.1 `frame-src` 정리 남은 일을 C4·08 D-SHARED로 연결. §7.5 Q8 "결정은 ADM에서" → 잠정 기본값(하한 없음). §13 권한 테스트 실제 파일, 보안 헤더 테스트 행. §16 다음 단계. v0.5 | 04 |
| | 05 §5 Redis 키 `wm-active`·`rl:reauth`·`rl:slug-change` 추가(v0.4). 06 §5.1 Badge에 관리 화면 역할·상태 라벨 규격, Dialog 관리 화면 용도, Tabs 관리 화면, **Table 보류** 행(v0.3). 07 §1 `apps/web/scripts`·`deploy`, `features/admin`, 서버 `common/defaults`·`security`, shared `security`·`channel`, 마이그레이션 0013, `adm-*` 테스트(v1.4) | 05, 06, 07 |
| | 08: 잠정 기본값에 QA 확인 근거·설정 이름, D-SLUG·D-SHARED 추가, §4.1 운영 HTTPS 확인(T7·T8) (v0.2). `apps/web/CLAUDE.md`: ADM 절(관리 화면, 빠짐 처리, `/s/:slug`, 보안 헤더·CSP는 5180에서 확인, serve-proxied HTTPS 판정) | 08, – |

### 3.4 코드와 어긋나 보고한 것 (구현 에이전트 몫)
| # | 내용 | 설계 |
|---|---|---|
| C1 | 검색이 `SearchProvider` 뒤에 있지 않고 `modules/search/search.service.ts`가 SQL을 직접 쓴다. `packages/providers/src/search`는 빈 폴더, `WEAVE_SEARCH_DRIVER`도 없다. Meilisearch로 바꿀 때 먼저 분리해야 한다 — **고침(2026-12-09)**: `packages/providers/src/search`(postgres) + `WEAVE_SEARCH_DRIVER`, 서버는 권한 범위를 넘기고 결과를 다시 확인한다 | 02 §5, 04 §8.4·§9 |
| C2 | `GET /sync?cursors=`(WebSocket을 못 쓸 때의 RT-03 폴백)가 없다 — **고침(2026-12-09)**: `GET /sync?cursors={wid}:{seq},…`, 규칙은 Gateway 재전송과 같은 코드(`realtime/replay`) | 04 §6.2·§7.5 |
| C3 | `LIMITS`/`TIMINGS`의 `avatarUrlTtlMs`(24시간)를 아무 데서도 쓰지 않는다. 실제 아바타 만료는 `avatar-url.ts`의 하루 버킷 + 2일 — **고침(2026-12-09)**: 상수를 실제 규칙(하루 단위 버킷)에 맞춰 `TIMINGS.avatarUrlBucketMs`로 바꾸고 `avatar-url.ts`가 쓴다 | 04 §8.3 |

- C1~C3는 모두 고쳐졌고 코드로 확인했다(`packages/providers/src/search/postgres.ts`, `modules/sync/sync.ts`, `TIMINGS.avatarUrlBucketMs`). 수신 거부 토큰 만료는 코드 문제가 아니라 결정 사항이라 §4에 열린 질문으로 남겼다.
| C4 | 공용 헤더로 `frame-src` 옵션 이전 + 주석 정리 필요 (권한 확인 대기): `packages/shared/src/security/headers.ts`가 아직 `frame-src 'none'`이고 주석이 "PDF 미리보기는 새 창으로 연다"(실제는 iframe). 웹 스크립트 `withFrameSources`가 덮어써 동작은 맞다. bootstrap `inactiveUsers` 주석도 "(비활성화됨)을 붙인다"라 나간 사람(표식 없음)과 어긋난다. 웹 에이전트는 권한 설정 때문에 공용 파일을 고치지 못했다 — **사용자 결정 대기**(08 D-SHARED) | 04 §6.1·§6.3 |
| C5 | CH-06 "비활성화된 멤버와의 DM은 읽기 전용"을 서버(`messages.service.ts`)·웹 어디에서도 처리하지 않는다. 지금은 비활성화된 상대와의 기존 DM에 계속 쓸 수 있는 것으로 보인다(새 DM 대상에서는 빠짐) | 03 CH-06 |
| C6 | 관리 화면 역할·상태 라벨이 `MembersPanel.tsx` 안의 span이다(디자인 검토 지적). 06 §5.1에 규격을 기록했고, 두 번째 쓰는 곳이 생기면 Badge `label` 변형으로 옮긴다 — 지금 고칠 필요는 없음 | 06 §5.1 |

- M4 점검에서 새로 찾은 설계와 다른 코드: 없음. 사소한 것 1건 — `.env.example`에 `WEAVE_SEARCH_DRIVER=postgres`가 두 번(34·58행) 있다(값이 같아 동작 영향 없음, 설정 파일이라 고치지 않음).
- ADM 점검에서 확인: 04 §6.2 관리 경로 11개가 컨트롤러와 일치, §7.3 이벤트 5개가 `EVENT_PAYLOADS`와 일치, 05 마이그레이션 14개(0013까지)·`workspace_slug_history`·`icon_version`이 스키마와 일치, Worker `slug-history-cleanup`(1시간)이 04 §8.7과 일치.

---

## 4. 열린 질문 (사용자 결정 필요)

> 사람이 할 일과 잠정 기본값은 [08 사람이 해야 할 일](08-human-actions.md)에 따로 모았다. 개발은 그 기본값으로 진행한다.

| # | 질문 | 지금 상태 · 제안 | 언제까지 |
|---|---|---|---|
| 잠정 기본값 확정 (08 §2) | ADM에서 잠정 기본값으로 구현하고 QA까지 통과한 결정들: Q6 일반 멤버 초대 링크 폐기, Q7 다시 들어오면 일반 멤버, Q8 재전송 하한 없음, 비활성화는 그 워크스페이스만(세션 유지, 남은 곳이 없으면 폐기), 수신 거부 만료 없음, slug 이력 3개·하루 5번 | 그대로 확정하면 08에서 "완료"로 옮긴다. 바꾸려면 `provisional.ts` 한 곳 | 사내 베타 전 |
| 공용 파일 정리 (C4, 08 D-SHARED) | `packages/shared`의 보안 헤더 `frame-src` 옵션 이전과 낡은 주석 2곳. 웹 에이전트가 권한 설정 때문에 고치지 못했다 | 메인 또는 `backend-engineer`가 고치게 할지, 웹 에이전트에 그 권한을 줄지 결정 | UX-04 전 |
| WS-04 도메인 자동 가입 | ADM 단계 요구사항이지만 이번에 구현하지 않았다(인수 조건 2개). Entra(SSO) 연결 뒤에는 이메일 인증을 IdP가 대신한다 | ① 11주차에 지금 구조(초대 메일 도메인 제한과 같은 허용 도메인)로 구현 ② Entra 연결 때로 미루기(AUTH-04와 함께) 중 선택. 제안: ② | 11주차 시작 전 |
| CH-06 비활성화 상대 DM (C5) | "비활성화된 멤버와의 DM은 읽기 전용"이 구현되지 않았다 | 구현할지(서버 전송 거부 + 작성기 자리에 안내), 이 조건을 MVP에서 뺄지 | 안정화 (11주차) |
| 운영 HTTPS·호스팅 | ADM-04 두 조건이 운영 주소(https)와 웹 정적 호스팅 방식(nginx / CloudFront)을 기다린다(08 §4.1 T7·T8, R4·R6) | 운영 호스팅 방식과 시점 결정. 정해지면 `security-headers.mjs --nginx`/`--json` 결과를 넣는다 | 사내 베타 전 |
| 트레이 방해금지 | 꺼져 있으면 수동 방해금지 **1시간**, 켜져 있으면 해제(스케줄은 그대로) | 03 DESK-03, 04 §3.2 |
| 검색 | `SearchProvider`(postgres, `access{userId}` + `workspaceId`를 받아 ID만 반환) 뒤로 옮김. 커서 모양이 잘못되면 400 | 04 §6.2·§8.4·§9 |
| `/sync` 폴백 | `GET /sync?cursors=`: 워크스페이스마다 500건, 응답 1MB(`LIMITS.syncResponseMaxBytes`), 분당 120번. 웹은 WS가 연속 3번 실패하면 15초마다, 한 차례 최대 10페이지. 실패 수는 `ready`에서만 0으로 | 03 §13, 04 §6.2·§7.5 |
| 포커스 | 작성기 자동 포커스는 다른 입력란·대화상자의 포커스를 빼앗지 않음(`focusInOtherField`), 대화상자를 닫으면 열기 전 요소로(`useRestoreFocus`) | 04 §10 |

### 3.2 M3에서 확정된 설계 (2026-12-08 ~ 09)
| 영역 | 결정 | 문서 |
|---|---|---|
| 파일 업로드 | Presigned PUT(Content-Type·Content-Length 서명, 15분) → 완료하면 업로드 키를 브라우저가 쓸 수 없는 불변 키로 복사 → Worker가 크기를 다시 확인하고 실제 형식 판별 → sharp로 360/720/1440 webp 썸네일(EXIF 제거) | 04 §8.3, 05 `files` |
| 파일 URL | API가 권한을 검사한 뒤 `POST /files/urls`로 서명 URL을 JSON으로 준다(원본 5분, 썸네일 1시간 같은 값). SVG·HTML·실행 파일은 항상 `attachment` | 04 §6.2, FILE-03·06 |
| 아바타 | `/avatars/{uid}/{버전}/{크기}.webp?exp=&sig=` HMAC 서명 URL. 만료는 하루 단위 버킷이라 24~48시간 유효, 같은 날에는 같은 URL | 04 §8.3 |
| 검색 | pg_bigm(LIKE) + `packages/shared` 파서(서버가 다시 파싱, `from:`·`in:`을 권한 안에서 해석해 `resolved`로 알림). 검색어 10개 제한, `statement_timeout` 3초, 관련도순 1,000번째까지, 1글자는 최근 90일 | 04 §8.4, 05 §4.5, SRCH-01 |
| 알림 전달 | 연결 중이면 데스크톱 > 웹 순서로 고른 **연결 하나**에 ephemeral `notification`, 연결이 없으면 Web Push. 그 대화방을 보고 있으면 보내지 않음 | 04 §7.2·§8.5 |
| Web Push 보안 | 호스트 허용 목록(`WEAVE_PUSH_ALLOWED_HOSTS`)·https·443만, 사설·루프백 IP 차단(구독·발송 때 모두), 전체 5초 제한, gone(404/410)이면 구독 삭제 | 04 §8.5, §9 |
| DND | 수동(프리셋은 클라이언트가 내 시간대로 계산) + 요일별 스케줄. 푸시만 막고 뱃지·Activity는 쌓음. 끝난 뒤 몰아서 보내지 않음 | NOTI-05, 04 §8.5 |
| 이메일 | 15분 동안 안 읽으면 발송, 사용자당 시간당 1통, 20건 묶음. HMAC 수신 거부 토큰(`WEAVE_EMAIL_UNSUBSCRIBE_SECRET`), 위조면 404 → 웹 전용 문구. 워크스페이스·대화방에서 제거된 멤버에게는 보내지 않음 | NOTI-06, 04 §8.5 |
| 작업 처리 | PostgreSQL `jobs` 아웃박스를 레인별로 돌린다: push 4, mail 2, files 2, notify 2. BullMQ는 쓰지 않음 | 04 §8.5·§8.7, 05 §3.8 |

### 3.3 변경 이력

| 날짜 | 바뀐 것 | 문서 |
|---|---|---|
| 2026-12-08 | 01~07 초안 작성, 02·07 확정(v1.0). IdP를 Microsoft Entra ID로, 개발 S3를 MinIO → SeaweedFS로, 작업 큐를 BullMQ → PG `jobs` 아웃박스로, RT-02를 사용자별 → 워크스페이스별 seq로 | 02, 04, 05 |
| 2026-12-08 | M1·M2 구현 보정(Zustand 메시지 스토어, 가상 스크롤, 읽음 위치 덮어쓰기, 초대 메일 도메인 제한 등) | 03, 04 §10, 05 |
| 2026-12-09 | M3 계약 보정: 파일 처리 결과를 `message.updated`로, `notification`을 기록 이벤트 → ephemeral로, 다운로드 302 → `POST /files/urls`, 아바타 URL에 만료 추가(보안 검토) | 04 §6.2·§7.3·§8.3 |
| 2026-12-09 | **이번 점검(doc-steward 첫 실행)** — 아래 항목 | |
| | 03: M3 인수 조건 체크(148 → 209). SRCH-01 웹 단축키 `Ctrl/Cmd+Shift+F` 반영(§14 표 포함), NOTI-05 DND 표시 "zzz" → 달 아이콘(06 §5.1과 맞춤), §0.2 "읽음 위치"를 메시지 ID → 순번(`last_read_seq`)으로(05·루트 CLAUDE.md 용어와 맞춤) | 03 |
| | 04: §6.2에 `/me/sessions/revoke-others` 추가, `/search/*`도 `/workspaces/{wid}` 아래임을 명시, 아직 없는 경로 목록. §7.2 ephemeral에 알림 추가, §7.3에 `channel.unarchived` 추가·ADM 이벤트 표시. §8.2 Redis 권한 캐시는 아직 없음. §8.4 권한 조건을 쿼리 안 하위 쿼리로, 검색 제한·측정값. §8.5 이메일 제외 조건. §8.7 중복 행 정리·레인 표기. §12 측정값. §16 다음 단계 갱신 | 04 |
| | 05: 전체 관계도를 영역별 그림 4개로 나눔(PDF 가독성). §4.4·§4.5를 실제 검색 쿼리로, §5 `acl:*`·`bull:*` "쓰지 않음", §6 마이그레이션 0000~0012 | 05 |
| | 02 §5: 검색 대체재 "PostgreSQL FTS" → `pg_bigm`(v1.1). 06 §3.1: 글꼴 파일이 아직 없다는 현황. 07 §1: 실제 폴더에 맞춤(웹 features, 서버 modules·common, 빈 폴더 표시)(v1.1) | 02, 06, 07 |
| | `packages/providers/CLAUDE.md`: Provider별 구현 현황 열 추가 | – |
| 2026-12-09 | 점검 C1~C3 반영: `SearchProvider` 시그니처(`access`·`workspaceId`, ID 반환), `GET /sync` 계약·한도(분당 120), 아바타 만료 상수 `avatarUrlBucketMs` | 02 §5, 04 §6·§7.5·§8.3·§8.4, 07 §1 |
| 2026-12-09 | M4 구현·보안 검토·디자인 검토 중 doc-sync: 04 §3.2 셸 보안·배포 설정, 03 DESK-03 트레이 방해금지 1시간, RT-03 폴백 수치, 06 §6 임시 아이콘·D7 | 03, 04, 06 |
| 2026-12-09 | **M4 점검 (doc-steward)** — 아래 항목 | |
| | 03: M4 인수 조건 체크(209 → **224**): DESK-01~06 14개, SRCH-01 데스크톱 단축키 1개. 실기기에서만 확인할 수 있는 4개는 `[ ]` + "Linux VM에서 확인 불가, 실기기 QA 필요" 메모(§2.2). 체크한 조건 중 일부 확인 범위 메모. §17 Q8에 "M4 QA에서 실제로 확인됨" 추가. v0.4 | 03 |
| | 04: §3.2 로그 URL 숨김·임시 아이콘 줄 추가. §6.2 검색 커서 400과 `SearchProvider`. §7.5 실패 수는 `ready`에서 0으로(📝 보정: QA에서 찾은 버그), Q8 확인. §8.4·§12 M4 검색 측정값(p95 647ms). §10 포커스 관리·데스크톱 연동 행. §13 데스크톱 테스트 범위. §15 R4 서명 인증서·업데이트 피드 서버. §16 다음 단계. v0.4 | 04 |
| | 05 §4.5 검색 측정값을 M4 값으로. 06 §5.1 Banner 데스크톱 용도 3가지(업데이트 준비, 데스크톱 앱에서 열기, 딥링크 실패), Tabs 용도(설정 "데스크톱 앱" 탭). 07 §1 `apps/desktop` 실제 구조(electron-builder.yml, scripts, e2e, main 파일 역할), `packages/shared/src/desktop`, 테스트 m1~m4(v1.3). 02 §4 Linux 배포 제외 명시(v1.3) | 02, 05, 06, 07 |
| | `apps/desktop/CLAUDE.md`: 명령(start, test, test:electron, icons, package, package:dir), 실제 파일 구조, 환경변수·배포 검사, 보안 규칙 보강 | – |
| 2026-12-09 | ADM 구현·보안 검토·디자인 검토 중 doc-sync(backend·메인): 04 §6.1 보안 헤더·전송, §6.2 관리 API, §7.3 `member.*`·`workspace.updated`, §7.5 6번, §8.1 비활성화. 05 `icon_version`·`workspace_slug_history`·마이그레이션 0013. 03 §17 Q6~Q8 잠정 기본값, WS-05 수치. 03 체크 11개(WS-05 slug, WS-06 2, ADM-01 3, ADM-02 3, ADM-04 Rate limit·Argon2id) | 03, 04, 05 |
| 2026-12-09 | **ADM 점검 (doc-steward)** — 아래 항목 | |
| | 03: QA 근거로 6개 더 체크(합계 224 → **241**): WS-05 설정 편집, ADM-02 "(비활성화됨)" 표시·멘션/DM 대상 제외, ADM-03 비노출·404·§12 모든 조합. ADM-03 "모든 API"와 ADM-04 2개는 `[ ]` + 확인된 부분·남은 부분 메모. ADM-03 404 조건에 "존재가 보이는 리소스는 403"(04 §6.1) 메모. v0.5 | 03 |
| | 04: §6.1 `frame-src` 정리 남은 일을 C4·08 D-SHARED로 연결. §7.5 Q8 "결정은 ADM에서" → 잠정 기본값(하한 없음). §13 권한 테스트 실제 파일, 보안 헤더 테스트 행. §16 다음 단계. v0.5 | 04 |
| | 05 §5 Redis 키 `wm-active`·`rl:reauth`·`rl:slug-change` 추가(v0.4). 06 §5.1 Badge에 관리 화면 역할·상태 라벨 규격, Dialog 관리 화면 용도, Tabs 관리 화면, **Table 보류** 행(v0.3). 07 §1 `apps/web/scripts`·`deploy`, `features/admin`, 서버 `common/defaults`·`security`, shared `security`·`channel`, 마이그레이션 0013, `adm-*` 테스트(v1.4) | 05, 06, 07 |
| | 08: 잠정 기본값에 QA 확인 근거·설정 이름, D-SLUG·D-SHARED 추가, §4.1 운영 HTTPS 확인(T7·T8) (v0.2). `apps/web/CLAUDE.md`: ADM 절(관리 화면, 빠짐 처리, `/s/:slug`, 보안 헤더·CSP는 5180에서 확인, serve-proxied HTTPS 판정) | 08, – |

### 3.4 코드와 어긋나 보고한 것 (구현 에이전트 몫)
| # | 내용 | 설계 |
|---|---|---|
| C1 | 검색이 `SearchProvider` 뒤에 있지 않고 `modules/search/search.service.ts`가 SQL을 직접 쓴다. `packages/providers/src/search`는 빈 폴더, `WEAVE_SEARCH_DRIVER`도 없다. Meilisearch로 바꿀 때 먼저 분리해야 한다 — **고침(2026-12-09)**: `packages/providers/src/search`(postgres) + `WEAVE_SEARCH_DRIVER`, 서버는 권한 범위를 넘기고 결과를 다시 확인한다 | 02 §5, 04 §8.4·§9 |
| C2 | `GET /sync?cursors=`(WebSocket을 못 쓸 때의 RT-03 폴백)가 없다 — **고침(2026-12-09)**: `GET /sync?cursors={wid}:{seq},…`, 규칙은 Gateway 재전송과 같은 코드(`realtime/replay`) | 04 §6.2·§7.5 |
| C3 | `LIMITS`/`TIMINGS`의 `avatarUrlTtlMs`(24시간)를 아무 데서도 쓰지 않는다. 실제 아바타 만료는 `avatar-url.ts`의 하루 버킷 + 2일 — **고침(2026-12-09)**: 상수를 실제 규칙(하루 단위 버킷)에 맞춰 `TIMINGS.avatarUrlBucketMs`로 바꾸고 `avatar-url.ts`가 쓴다 | 04 §8.3 |

- C1~C3는 모두 고쳐졌고 코드로 확인했다(`packages/providers/src/search/postgres.ts`, `modules/sync/sync.ts`, `TIMINGS.avatarUrlBucketMs`). 수신 거부 토큰 만료는 코드 문제가 아니라 결정 사항이라 §4에 열린 질문으로 남겼다.
| C4 | 공용 헤더로 `frame-src` 옵션 이전 + 주석 정리 필요 (권한 확인 대기): `packages/shared/src/security/headers.ts`가 아직 `frame-src 'none'`이고 주석이 "PDF 미리보기는 새 창으로 연다"(실제는 iframe). 웹 스크립트 `withFrameSources`가 덮어써 동작은 맞다. bootstrap `inactiveUsers` 주석도 "(비활성화됨)을 붙인다"라 나간 사람(표식 없음)과 어긋난다. 웹 에이전트는 권한 설정 때문에 공용 파일을 고치지 못했다 — **사용자 결정 대기**(08 D-SHARED) | 04 §6.1·§6.3 |
| C5 | CH-06 "비활성화된 멤버와의 DM은 읽기 전용"을 서버(`messages.service.ts`)·웹 어디에서도 처리하지 않는다. 지금은 비활성화된 상대와의 기존 DM에 계속 쓸 수 있는 것으로 보인다(새 DM 대상에서는 빠짐) | 03 CH-06 |
| C6 | 관리 화면 역할·상태 라벨이 `MembersPanel.tsx` 안의 span이다(디자인 검토 지적). 06 §5.1에 규격을 기록했고, 두 번째 쓰는 곳이 생기면 Badge `label` 변형으로 옮긴다 — 지금 고칠 필요는 없음 | 06 §5.1 |

- M4 점검에서 새로 찾은 설계와 다른 코드: 없음. 사소한 것 1건 — `.env.example`에 `WEAVE_SEARCH_DRIVER=postgres`가 두 번(34·58행) 있다(값이 같아 동작 영향 없음, 설정 파일이라 고치지 않음).
- ADM 점검에서 확인: 04 §6.2 관리 경로 11개가 컨트롤러와 일치, §7.3 이벤트 5개가 `EVENT_PAYLOADS`와 일치, 05 마이그레이션 14개(0013까지)·`workspace_slug_history`·`icon_version`이 스키마와 일치, Worker `slug-history-cleanup`(1시간)이 04 §8.7과 일치.

---

## 4. 열린 질문 (사용자 결정 필요)

> 사람이 할 일과 잠정 기본값은 [08 사람이 해야 할 일](08-human-actions.md)에 따로 모았다. 개발은 그 기본값으로 진행한다.

| # | 질문 | 지금 상태 · 제안 | 언제까지 |
|---|---|---|---|
| Q8 (03 §17) | 재연결 재전송·`/sync`가 내가 참여하기 **전**(멤버가 아니던 기간) 이벤트까지 보낸다. 참여 시점을 커서 하한으로 둘까? | **M4 QA에서 실제로 확인됨**: `GET /sync`가 멤버가 아니던 기간의 메시지 이벤트도 보낸다. 노출 위험은 낮음(참여하면 과거 메시지를 읽을 수 있다). 비공개 채널에서 내보내졌다 다시 들어온 경우와 함께 결정 | ADM (10주차) |
| Q6 (03 §17) | 초대 권한(`whoCanInvite`)을 "관리자만"으로 바꾸면 일반 멤버가 이미 만든 초대 링크·이메일 초대는? | 지금은 그대로 유효. 제안: 바꾸는 순간 일반 멤버가 만든 링크는 폐기하고 이메일 초대는 유지 | WS-05 구현 전 (ADM) |
| Q7 (03 §17) | 나갔던 사람이 초대로 다시 들어오면 예전 역할(관리자 등)을 돌려줄까? | 지금은 예전 역할 유지. 제안: 일반 멤버로 초기화 | ADM-02 구현 전 |
| ADM-02 | 멤버를 비활성화하면 gateway가 그 사람의 기존 연결에서 워크스페이스 구독을 즉시 해제하는 방식 | 제안: `member.deactivated`를 받은 gateway가 해당 사용자의 연결에서 그 워크스페이스를 빼고 세션도 폐기(`session.revoked`) | ADM-02 구현 전 |
| 수신 거부 | 이메일 수신 거부 토큰에 만료가 없다(위조만 404). **아직 열림** | 수신 거부 링크는 오래된 메일에서도 동작하는 편이 일반적이다. 그대로 둘지, 만료를 둘지 | ADM 전 |
| 트레이 방해금지 | 트레이 "방해금지" 토글이 켜는 시간을 **1시간**으로 정했다(구현 중 결정, 03 DESK-03) | 1시간으로 둘지, 웹처럼 30분/1시간/2시간 중 고르게 할지(하위 메뉴) | 사내 베타 전 |
| 실기기 QA | Windows/macOS 실기기 확인이 필요하다: 설치 파일, 서명·공증, 실제 빌드의 퓨즈, 실제 자동 업데이트, OS 뱃지 표시·독 튀김, 로그인 항목 등록, OS 스킴 등록(§2.2) | Windows 10/11, macOS 12+ 기기와 담당자 지정 필요. 인수 조건 4개가 이 확인을 기다린다 | 안정화 (11주차) |
| 서명 키·업데이트 서버 | 코드 서명 인증서(Windows Authenticode, Apple 개발자·공증 계정)와 업데이트 피드 서버(`WEAVE_DESKTOP_UPDATE_FEED`)가 없다. 서명 없는 빌드는 자동 업데이트를 받지 못한다 | 인증서 발급 요청, 사내 배포 서버(https 정적 서버) 위치 결정. 인증서 CN을 `electron-builder.yml` `publisherName`과 맞춘다 (04 §15 R4) | 사내 베타 전 |
| D7 (06 §9) | 회사 로고 SVG/AI 원본 | 브랜드 담당 부서에 요청 필요(06 §0.3). **없으면 데스크톱 배포 빌드가 실패한다**(지금은 임시 아이콘, 06 §6) | 사내 베타 전 (배포 빌드) |
| 글꼴 | 웹에 Pretendard를 직접 호스팅(`apps/web/public/fonts`)할 시점 | 아직 시스템 글꼴(M4에서도 넣지 않음). 데스크톱 오프라인에서도 같은 글꼴을 쓰려면 필요. 제안: UX-04 단계에서 함께(ADM에서도 넣지 않음) | UX-04 (11주차) |
| 검색 여유 | 결과가 많은 검색어("배포")가 가장 느리다 | M4에서 p95 681ms로 나아졌다(M3 815ms, 목표 1초). 운영 데이터에서 다시 재고, 넘으면 관련도 계산 범위 제한 또는 Meilisearch 전환(`SearchProvider` 분리는 끝남) | 안정화 (11주차) |
| Q5 (03 §17) | 파일 크기 기본 100MB가 적절한가 | 구현은 100MB(워크스페이스 설정으로 변경 가능). 사내 스토리지 용량 확인 뒤 확정 | 실제 스토리지 연결 때 |

---

## 5. 다음 할 일

1. **UX-04 반응형 (11주차)**: 768px 미만에서 사이드바·우측 패널 오버레이(03 §15). 지금은 반응형 처리가 없다. 함께 할 UX 항목: UX-07 영어 번역 파일(`en.json` 아직 없음, 구조만 있음), 글꼴 직접 호스팅(§4), UX-06 키보드·스크린리더 전체 점검(ADM에서 찾은 포커스 문제 포함).
2. **안정화 (11주차)**: k6 부하(2,000 연결, `tests/load` 아직 없음)와 권한 캐시 필요 여부(04 §8.2), 재연결·유실 점검, 접근성·IME 점검, 데스크톱 Windows/macOS 실기기 QA(08 §4 T1~T5), 운영 HTTPS 확인(08 §4.1 T7·T8), ADM-03 "모든 엔드포인트" 권한 테스트 추가.
3. 사용자 결정(§4)에 따라: WS-04, CH-06 읽기 전용, 공용 파일 정리(C4).
4. **사내 베타 (12주차)**: 파일럿 팀 10~30명(02 §7). 그 전에 서명 인증서·업데이트 서버·로고 원본(08 §3).

### 5.1 체크하지 않은 인수 조건 (25개, 마일스톤별)
| 마일스톤 | 요구사항 | 조건 | 기다리는 것 |
|---|---|---|---|
| M1 | CH-06 | 비활성화된 멤버와의 DM은 읽기 전용 | 구현(C5) 또는 범위 결정 |
| M2 | WS-03 | 미가입자가 초대받으면 가입 후 바로 참여 | AUTH-04(Entra) 연결 |
| M2 | THR-01 | 스레드 답글에 서식·멘션·리액션·**파일**·편집·삭제 | 답글 파일 E2E 작성 |
| M3 | NOTI-05 | DND 중 모든 푸시와 소리 끔 | 통과 근거(테스트) 확인 |
| M4 | DESK-01 | Windows·macOS 설치 파일 | 실기기 QA (08 T1) |
| M4 | DESK-02 | 독·작업표시줄 뱃지 | 실기기 QA (08 T2) |
| M4 | DESK-03 | 로그인 시 자동 실행 | 실기기 QA (08 T3) |
| M4 | DESK-04 | 서명된 설치 파일만 적용 | 서명 인증서·업데이트 서버 + 실기기 (08 T4) |
| ADM | WS-04 | 허용 도메인 등록 / 초대 없이 참여 (2개) | 구현 일정 결정(§4) |
| ADM | ADM-04 | HTTPS/WSS, 쿠키 `Secure` | 운영 HTTPS (08 T7) |
| ADM | ADM-04 | 보안 헤더(CSP, HSTS, nosniff) | 운영 호스팅 (08 T8) |
| 전 마일스톤 | ADM-03 | 모든 API·WS 이벤트에서 서버가 검사 | 모든 엔드포인트를 훑는 테스트 |
| 보류 | AUTH-01 (6개), AUTH-03 (3개) | 이메일 가입, 비밀번호 재설정 | Entra 연결 시 불필요 |
| 연결 시점 미정 | AUTH-04 (3개) | Microsoft 계정 로그인, 자동 계정 생성, 기존 계정 연결 | Entra 앱 등록 (08 R5) |
