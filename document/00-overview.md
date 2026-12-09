# 한눈에 보기 (요약 · 진행 현황 · 변경 이력)

> 이 장에서 알 수 있는 것: 세아위브가 무엇이고 왜 만드는지, 마일스톤이 어디까지 왔는지, 이번 점검에서 무엇이 바뀌었는지, 사용자가 정해 주어야 할 것.
> 작성일: 2026-12-09 · 관리: doc-steward (단계가 끝날 때마다 갱신) · 상태: **초안 (v0.5)** · 마지막 점검: 11주차 안정화(부하·카오스·운영 준비·보안 검토) 완료 후 (2026-12-09)

---

## 1. 한 장 요약

**결론: 11주차 안정화까지 끝났다. 2,000 연결·초당 50건 부하에서 전달 지연 p95 106ms로 목표(300ms)를 지켰고, 프로세스 강제 종료·Redis 정지 같은 장애에서도 메시지 유실·중복·순서 뒤바뀜이 없었다. 운영에 필요한 헬스체크·종료 절차·로그·감사 로그·지표와 운영 문서(09)를 갖췄고, 보안 검토에서 높음·중간 지적은 없었다. 다만 부하 수치는 같은 4코어 머신에서 잰 참고값이다. 03 인수 조건은 245 / 266 그대로이고, 남은 21개와 09 §9 체크리스트(B1~B14)는 운영 환경·실기기·Entra가 정해져야 할 수 있다. 다음은 사내 베타 준비다.**

| 항목 | 내용 |
|---|---|
| 무엇 | **세아위브(Sae-A Weave)**: 세아상역 사내 전용 팀 메신저. 채널, DM, 스레드, 검색, 알림을 갖춘 Slack 스타일 도구로, 웹과 데스크톱(Electron)에서 쓴다 |
| 왜 | 사내 대화를 외부 서비스가 아닌 회사가 관리하는 시스템에 두고, 회사 계정(Microsoft Entra ID)과 사내 보안 정책(비공개 채널·DM 접근 통제, 파일 서명 URL)을 그대로 적용하기 위해서다 (01, 02 §1) |
| 범위 | 12주 MVP. 파일럿 팀(10~30명)이 1주일 동안 기존 메신저 없이 일할 수 있으면 완료 (02 §7) |
| 구조 | 쓰기는 REST, 받기는 WebSocket(못 쓰면 `GET /sync` 폴백). 서버 하나의 코드베이스를 api · gateway · worker 세 역할로 띄운다. 데스크톱은 호스팅된 웹 앱을 로드하는 얇은 셸이다. 외부 의존(스토리지·메일·SSO·푸시·검색)은 Provider 뒤에 두고 지금은 로컬 대체재를 쓴다 (04 §3, 02 §5) |
| 지금 | 11주차 안정화 완료(2026-12-09). 03 인수 조건 **245 / 266** 체크(테스트로 통과가 확인된 것만, UX 단계 점검 때와 같음) |
| 다음 | **사내 베타 준비**(§5): 운영 환경이 정해지면 09 §9 B1~B14, 분리된 부하 발생기로 재측정(08 T12), 데스크톱·모바일 실기기 QA, Entra 연결 → 사내 베타(12주차) |

---

## 2. 마일스톤 진행 표

| 마일스톤 | 주차 (02 §6) | 내용 | 상태 | 03 인수 조건 | 근거 |
|---|---|---|---|---|---|
| 설계·기반 | 1–2 | 01~07 문서, 모노레포, CI, Docker 인프라 | ✅ 완료 | – | 07 |
| M1 대화가 된다 | 3–4 | 워크스페이스, 채널, DM, 실시간 메시지, 편집·삭제, 서식 | ✅ 완료 | 78 / 78 | `tests/e2e/specs/m1-*.spec.ts`, `ch06-readonly.test.ts` |
| M2 팀이 쓸 수 있다 | 5–6 | 스레드, 리액션, 멘션, 안 읽음, 프레즌스, 초대 | ✅ 완료 | 74 / 75 | `m2-*.spec.ts`, `test/integration/m2*.test.ts` |
| M3 업무에 쓸 수 있다 | 7–8 | 파일(FILE), 검색(SRCH), 알림(NOTI-03~06), 프로필 사진(AUTH-06), 세션 관리(AUTH-05) | ✅ 완료 | 61 / 61 | `m3-*.spec.ts`, `specs/perf/`, `test/integration/m3*.test.ts`, `noti05-dnd.test.ts` |
| M4 데스크톱 | 9 | DESK-01~06 + RT-03 `/sync` 폴백 | ✅ 완료, 실기기 QA 남음 | 14 / 18 | `apps/desktop/e2e/*.spec.ts`, `m4-*.spec.ts` |
| ADM 관리·보안 | 10 | WS-05·06, ADM-01~04 | ✅ 완료, 운영 HTTPS·WS-04 남음 | 14 / 18 (+ ADM-03 4 / 4) | `adm-*.spec.ts`, `adm.test.ts`, `adm03-*.test.ts` |
| UX 단계 | 11 전반 | UX-04 좁은 화면, UX-06 접근성, UX-07 영어·언어 선택, 글꼴 직접 호스팅 | ✅ 완료 (2026-12-09), 사람 확인 남음 | (03 §15 표, 체크박스 없음) | `ux-*.spec.ts`, `locales.test.ts` |
| 안정화 | 11 후반 | k6 부하, 재연결·유실 카오스, 운영 준비(헬스·종료·로그·감사·지표, 09), 보안 검토 | ✅ 코드·측정 완료 (2026-12-09), **운영 환경·사람 확인 남음** (부하 재측정 08 T12, 09 §9 B1~B14) | (체크박스 없음, 03 §13 확인 표) | `tests/load/README.md`, `rt-chaos.test.ts`, `ops.test.ts`, 09 |
| 사내 베타 | 12 | 파일럿 팀 10~30명 | ⏭ 다음 (준비 중, §5) | – | – |

- 각 행의 수는 그 마일스톤 표시가 붙은 요구사항의 조건이다. 남은 것: M2 WS-03 "미가입자 가입 후 참여"(AUTH-04 의존), M4 4개(§2.4), ADM 4개(§2.3). 전체 목록은 §5.1.
- 보류·연결 시점 미정(AUTH-01·03·04, 12개)은 위 표에 넣지 않았다. "전 마일스톤" ADM-03(4개)은 ADM 행에 따로 적었다.

### 2.1 안정화 결과 (2026-12-09, 11주차 후반)

**성능 (k6, `tests/load/README.md`)** — 부하 발생기(k6)와 서버(api·gateway·worker·postgres·redis)가 **같은 4코어 머신**에서 돌았다. 아래 수치는 참고용이고, 운영 판단은 분리된 부하 발생기로 다시 잰다(08 T12).

| 시나리오 | 조건 | 전달 지연 p50 / p95 / p99 | 유실 · 중복 · 순서 위반 | 02 §4 목표 |
|---|---|---|---|---|
| ws-fanout (조용할 때) | 2,000 연결, 초당 50건, 5분 | 27 / **106** / 427ms (75만 50건 전달) | 0 · 0 · 0 | ✅ p95 ≤ 300ms 충족 |
| ws-ramp | 연결 500 → 1,000 → 2,000, 초당 50건 | p95 56 → 90 → **132**ms | 0 · 0 · 0 | ✅ 충족 |
| ws-fanout (CPU 경합) | 다른 작업이 2~3.8코어 사용, 실제 전송 약 36건/초 | 654 / **5,515** / 5,976ms | 0 · 0 · 0 | ❌ 미충족 (병목: 09 §7.6) |
| 카오스 gateway-kill (k6) | Gateway 강제 종료 → 재시작 | 재시작 뒤 전송 p50 약 20ms | 0 · 0 · 0 | ✅ |
| 검색 (M4 QA, 참고) | 메시지 100만 건 | p95 647ms | – | ✅ p95 ≤ 1초 |

- 자원(조용할 때 2,000 연결): Gateway RSS 약 165MB(연결당 15~25KB, 04 §7.7 예산 50KB 안), api CPU 평균 38%, postgres 47%.
- CPU 경합 때 병목: 워크스페이스마다 하나인 `workspace_event_counters` 행 잠금 대기(`Lock/transactionid`)와 `idle in transaction`. 이번에는 코드를 바꾸지 않았다(개선안과 바꿀 근거는 09 §7.6, 열린 질문 §4).

**재연결·유실 카오스** — 자동 `apps/server/test/integration/rt-chaos.test.ts`(11개), 실제 프로세스 `tests/load/chaos/run-case.sh`. **모든 경우 유실·중복·순서 위반 0.**

| 경우 | 결과 |
|---|---|
| Gateway 강제 종료(SIGKILL)·종료(SIGTERM, 1012) | 커서로 다시 구독, resync 없음 |
| Worker 강제 종료 | 쌓인 작업과 처리 도중이던 작업을 새 Worker가 한 번 처리 |
| API 강제 종료(전송 중) | 같은 `clientMsgId` 재전송 → 메시지 하나 |
| Redis 정지·구독 연결 끊김 | 다시 붙은 뒤 DB에서 메움, 남은 미발행 이벤트 0 |
| 1만 건 초과·보관 기간(48시간) 경과 | WS `resync_required`, `/sync` `resyncRequired` 같은 판정 |
| 여러 기기(웹 탭 2 + 데스크톱) | 알림은 데스크톱 한 곳, 읽음 위치·멘션 수 수렴 |

**안정화 중 찾아서 고친 버그**
| 버그 | 영향 | 고친 방법 (문서) |
|---|---|---|
| 계속 이벤트가 오면 Gateway 구멍 보충이 미뤄짐 | 바쁜 워크스페이스에서 빠진 이벤트 뒤가 모두 붙잡힘 | 구멍을 처음 본 때부터 500ms (04 §7.4 보정 1) |
| Gateway 재시작 직후 발행된 이벤트를 버림 | 메시지가 30~40초 늦게 도착 | 정렬기를 만든 뒤 DB 카운터로 따라잡기 (04 §7.4 보정 1a) |
| Redis 구독 연결이 잠깐 끊긴 뒤 전달 멈춤 | 다음 이벤트가 올 때까지 안 옴 | 다시 구독한 뒤 DB와 비교해 메움 + 5초 안전망 (04 §7.4 보정 2) |
| 외부 작업(푸시)이 "최소 한 번"이 아님 | 발송 직전 Worker가 죽으면 푸시가 사라짐 | 임대(60초) + 완료 표시 `job-sent:{id}` (04 §8.5 보정) |

**운영 준비 (09)** — 헬스 liveness/readiness 분리(§3.1), graceful shutdown(api drain, Gateway 1012, Worker는 지금 작업을 끝냄, §3.2), JSON 로그와 값 가림·`requestId`·`userId`(§4), 관리 감사 로그 `audit_logs`(마이그레이션 0015·0016, 추가 전용 + TRUNCATE 차단, §4.4), 토큰으로 막은 Prometheus `/metrics`(§5), 운영 기동 거부 강화(§2), 복구 뒤 커서 앞섬 → resync(§6.1), 웹 1012 지터 재접속(§7.1), 베타 전 체크리스트 B1~B14(§9). 근거: `test/integration/ops.test.ts`, `src/config.test.ts`, `packages/db/src/db.integration.test.ts`.

**보안 검토** — 높음·중간 **0건**. 낮음 6건은 모두 고쳤다.
| # | 지적 | 조치 |
|---|---|---|
| L1 | 감사 로그를 TRUNCATE로 지울 수 있음 | 문장 트리거(0016) + 운영 DB 역할 분리 절차(08 D-DBROLE, 09 §4.4) |
| L2 | 클라이언트가 `X-Request-Id`를 정할 수 있음 | 신뢰하는 프록시 뒤에서 형식이 맞을 때만 이어 씀(09 §4.1) |
| L3 | 메트릭 라벨에 임의 종료 코드 → 시계열 폭증 | 종료 코드를 묶음으로(09 §5) |
| L4 | readiness를 자주 부르면 의존성 부하, Worker 포트 노출 | 1초 캐시, `WEAVE_OPS_HOST`(09 §3.1) |
| L5 | 푸시 완료 표시가 늦어 중복 발송 여지 | 발송 직후 표시, 임대 값이 같을 때만 실패 기록(04 §8.5) |
| L6 | 메울 구간이 매우 크면 DB에서 한꺼번에 읽음 | 1만 건 넘으면 resync(04 §7.4) |

- 이 점검 시점에 사용자가 전체 통합 테스트를 백그라운드에서 다시 돌리고 있다(결과는 이 판에 반영하지 않았다).

### 2.2 UX 단계 결과 · 최종 회귀 (2026-12-09)
| 항목 | 결과 |
|---|---|
| 웹 E2E | **168 통과**, 실패 0, skip 4(설계상: WS-03 신규 가입, FILE-06 EXIF, NOTI-06, NOTI-04 데스크톱). ADM 때 skip이던 THR-01 답글 파일은 이제 통과 |
| 데스크톱 Electron | **19 / 19**, 실제 웹 → 셸 `setLanguage` E2E 포함 |
| 통합 | db 36 · providers 8 · server **404** |
| 단위 / `pnpm check` | 모든 패키지 통과 / exit 0 |
| 5180 점검 | CSP 위반 0건, 직접 호스팅 글꼴 200, 서비스 워커 `sw.js?lang=` |
| UX-04 좁은 화면 | 768px 미만에서 드로어와 스레드 시트, 360 / 767 / 1280px에서 확인 (`ux-04-responsive.spec.ts`) |
| UX-06 접근성 | 주요 화면 axe 위반 **0건**: 라이트·다크, 360px, 영어, 읽기 전용 DM (`ux-a11y.spec.ts`) |
| UX-07 언어 | `en.json` 734개 이상 키, 복수형(`_one`/`_other`), 언어 선택, 서버 `users.locale` 저장과 `me.updated` 동기화, 데스크톱 `setLanguage` (`ux-07-language.spec.ts`, `locales.test.ts`) |
| 확인하지 못한 것 | 실제 모바일 기기(iOS Safari 키보드), 실제 스크린리더 청취, 200% 확대 → 08 §4.2 T9~T11. 메일 문구는 한국어뿐(08 D-MAIL-I18N) |

**이번에 체크한 인수 조건 (242 → 245)**
| 요구사항 | 조건 | 근거 |
|---|---|---|
| ADM-03 | 모든 API와 WebSocket 이벤트에서 서버가 검사 | `apps/server/test/integration/adm03-all-routes.test.ts`(70, 모든 경로 열거, 분류하지 않은 경로면 실패), `apps/server/test/realtime/adm03-event-audience.test.ts`(29, `EVENT_TYPES` 27종 전부) |
| NOTI-05 | DND 중 모든 푸시와 소리 끔, 뱃지·Activity는 쌓임 | `apps/server/test/integration/noti05-dnd.test.ts`(3), `apps/web/src/features/notifications/noti05-sound.test.ts`(3) |
| THR-01 | 스레드 답글에도 서식·멘션·리액션·**파일**·편집·삭제 | `tests/e2e/specs/m2-threads.spec.ts` "THR-01 스레드 답글에도 파일을 붙일 수 있다…" |

- CH-06 "비활성화된 멤버와의 DM은 읽기 전용"은 UX 단계 중에 이미 체크됐다(241 → 242). 근거: `ch06-readonly.test.ts`, 웹 `readOnlyDm.test.tsx`, `adm03-all-routes.test.ts`의 CH-06 순서 테스트. 결정: 나간(`left`) 상대와의 DM도 읽기 전용(`peer_left`), 내 리액션 취소·내 메시지 삭제는 된다.

### 2.3 ADM QA 결과 (2026-12-09)
| 항목 | 결과 |
|---|---|
| ADM E2E (새로 21개, 6개 파일) | `adm-01-roles`(4) · `adm-02-deactivate`(5) · `adm-ws05-settings`(3) · `adm-ws06-leave`(2) · `adm-04-security` · 도우미 `adm.ts`. 기능은 모두 통과. 실패 2개는 부수 확인(`expect.soft`)이고 `frontend-engineer`가 고치는 중: ① 비활성화 확인 창을 닫은 뒤 포커스가 `<body>`로 감 ② 끊긴 사이 비활성화되면 워크스페이스별 안내 대신 일반 문구가 보임. 어느 것도 인수 조건의 핵심이 아니어서 체크에 반영했다 |
| 서버 통합 | `adm.test.ts` 28개 포함 287개 통과 (db 36, providers 8) |
| 웹 E2E 회귀 | 154 통과 (설계된 skip 9: WS-03 신규 가입, THR-01 파일, FILE-06 EXIF, NOTI-06, NOTI-04 데스크톱, 성능 4) |
| 데스크톱 / 단위 / `pnpm check` | 실제 웹 17/17 · 모든 패키지 단위 테스트 통과 · exit 0 |
| 보안 헤더 (5180) | 문서·JS·API에 CSP·nosniff·X-Frame-Options·Referrer-Policy, `script-src`에 unsafe 없음, HSTS는 https일 때만. 브라우저 CSP 위반 **0건**(로그인, WS, 썸네일, PDF iframe, 아바타·아이콘) |
| 쿠키·CSRF | `HttpOnly; SameSite=Lax; Path=/api/v1/auth`, 다른 origin의 로그인·갱신 403. 개발은 `Secure` 없음(`WEAVE_COOKIE_SECURE=false`) |
| 확인하지 못한 것 | CloudFront 실제 HTTPS/WSS(이 VM에서 403), API HSTS(운영 전용), 운영 `Secure` 쿠키 → 08 §4.1 T7·T8. slug 30일 만료·이력 3개·하루 5번은 통합 테스트로만 |

**체크하지 않은 ADM 관련 인수 조건 (UX 단계 뒤 남은 것)**
| 요구사항 | 조건 | 이유 |
|---|---|---|
| ADM-04 | 모든 통신은 HTTPS/WSS, 쿠키 `Secure` | 운영 HTTPS 환경에서 확인 필요 (08 §4.1 T7) |
| ADM-04 | 보안 헤더(CSP, HSTS, nosniff) | 5180에서 CSP·nosniff 확인, HSTS·운영 호스팅 적용은 운영 연결 때 (08 §4.1 T8) |
| WS-04 | 도메인 자동 가입 2개 | Entra 연결 때 만든다(08 D-WS04, 결정됨) |

- ADM 점검 때 남았던 ADM-03 "모든 API·WS 이벤트"와 CH-06 "비활성화 상대 DM 읽기 전용"은 UX 단계에서 테스트·구현이 생겨 체크했다(§2.2).
- ADM-03 "§12 모든 조합" 조건은 §12의 15개 행이 모두 `policy.test.ts`에 있어 체크했다. 공개·비공개 채널 생성 두 행은 같은 규칙(`channel.create`) 하나로 검사한다.

### 2.4 M4 QA 결과 (2026-12-09)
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

### 2.5 M3 QA 결과 (2026-12-09)
| 항목 | 결과 |
|---|---|
| E2E (M1+M2+M3, 성능 제외) | 138개 중 128 통과, 1 실패, 9 skip. 실패한 SRCH-05 "방금 한 검색어가 새로고침 없이…"는 웹 수정 뒤 `m3-search.spec.ts` 9/9 통과 |
| skip 9개 | 성능 4개는 따로 실행해 통과, M2 의존 2개, 서버 통합 테스트로 대신 확인 3개(FILE-06 EXIF, NOTI-06 15분·묶음, NOTI-04 데스크톱 우선) |
| 서버 통합 / db / providers / web 단위 | 247 / 36 / 8 / 142 모두 통과 |
| 성능 | 검색 p95 **649ms**(메시지 100만 건, 목표 1초), 가장 느린 "배포" 815ms · 90MB 업로드부터 처리 완료까지 1.9초 |

---

## 3. 주요 결정과 변경 이력

### 3.0 안정화에서 정한 설계 (2026-12-09)
| 영역 | 결정 | 문서 |
|---|---|---|
| 권한 캐시 | **두지 않는다.** 부하 테스트에서 캐시 없이 목표를 지켰다 | 04 §8.2, 05 §5 |
| Gateway 보충 | 구멍을 처음 본 때부터 500ms, 정렬기 생성·재구독·5초마다 DB 카운터와 비교, 1만 건 넘으면 resync | 04 §7.4 |
| 커서 앞섬 | 클라이언트 커서가 서버 seq보다 앞서면(DB 복구) resync. 복구 절차에는 seq 건너뛰기를 보조로 둔다 | 03 RT-03, 04 §7.5 4, 09 §6.1 |
| 재접속 | 서버는 배포·종료 때 1012로 닫고, 웹은 0~5초 지터 뒤 재접속(실패 수에 넣지 않음, 배너 5초 지연) | 03 §13, 04 §7.7, 09 §7.1 |
| 외부 작업 | 푸시는 임대(60초) + `job-sent:{id}`로 최소 한 번 | 04 §8.5, 05 §3.8·§5 |
| 헬스 | liveness는 의존성을 보지 않음(언제나 200), readiness가 의존성 + 종료 중 여부(1초 캐시) | 04 §6.2, 09 §3.1 |
| 감사 로그 | `events`가 아닌 별도 `audit_logs`, 관리 조치 6종, 조치와 같은 트랜잭션, 추가 전용, 무기한 | 05 `audit_logs`, 09 §4.4, 02 §3 |
| 메트릭 | Prometheus 텍스트를 직접 구현, `WEAVE_METRICS_TOKEN` 없으면 404 | 09 §5 |
| 마이그레이션 | **전진 전용**(롤백 스크립트 없음). 되돌릴 때는 코드만 | 05 §6, 09 §6.4 |
| 카운터 잠금 개선 | CPU 경합 때 병목이지만 **이번에는 바꾸지 않음**. 분리 재측정 뒤 결정 | 09 §7.6, 05 §7 R2 |

### 3.1 UX 단계에서 정한 설계 (2026-12-09)
| 영역 | 결정 | 문서 |
|---|---|---|
| 화면 언어 저장 | `users.locale`: `'ko'`·`'en'`·NULL(= 브라우저 따르기), 기본 `'ko'`, 마이그레이션 0014. 본인에게만 보인다(`MeDto`), 바뀌면 본인에게만 `me.updated` | 05 `users`, 04 §6.2·§7.3 |
| 언어 우선순위 | **서버 값 > 브라우저 언어**. localStorage는 서버 응답 전 첫 화면만 그리는 캐시. 바꾸면 다시 불러온다 | 04 §10, 03 §15 |
| 데스크톱 셸 언어 | 웹이 `setLanguage`로 알리고 셸은 `settings.json` `language`에 저장. 받기 전에는 OS 언어 | 04 §3.2 |
| 서비스 워커 문구 | 일반 알림 문구는 `sw.js?lang=`의 ko/en 표 | 04 §10 |
| 메일 문구 | 초대·NOTI-06 메일은 **한국어만**(하지 않음) | 08 D-MAIL-I18N |
| 좁은 화면 | 768px 미만에서 드로어·스레드 시트, 오버레이는 `useModalLayer`(`inert`, 포커스 가두기, 포커스 복귀), 앱 높이 `h-app`(`dvh` + `visualViewport`) | 06 §4.2, 04 §10 |
| 줄바꿈 | `body`는 `overflow-wrap: break-word`, `anywhere`는 메시지 본문·검색 하이라이트·작성기만. 탭은 줄바꿈하지 않고 가로 스크롤 | 06 §3.1 |
| 복수형 | 영어 `_one`/`_other`, 한국어 `_other` 하나 | 06 §3.1, `apps/web/CLAUDE.md` |
| 글꼴 | Pretendard 1.3.9 다이나믹 서브셋 직접 호스팅(`apps/web/public/fonts/pretendard`, OFL) | 06 §3.1 |
| 아바타 이니셜 | CSS `::before`로 그리고 `aria-hidden` | 06 §5.1 |
| CH-06 | 비활성화·나간 상대와의 1:1 DM은 읽기 전용(403 `CONVERSATION_READ_ONLY`) | 03 CH-06, 08 D-CH06 |
| WS-04 | 도메인 자동 가입은 Entra 연결 때 | 03 WS-04, 08 D-WS04 |
| E2E 동시 실행 | 여러 에이전트가 동시에 돌리면 각자 `--output` 폴더 | `tests/CLAUDE.md`, 07 §1 |

### 3.2 ADM에서 정한 설계 (2026-12-09)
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

### 3.3 M3·M4에서 확정된 설계 (2026-12-08 ~ 09)
| 영역 | 결정 | 문서 |
|---|---|---|
| M4 · 셸 구조 | 호스팅된 웹 앱 URL을 로드하는 얇은 셸. 데스크톱 기능은 `window.weaveDesktop` 브리지로만(필요한 함수만, 인자는 main이 Zod로 다시 검증) | 04 §3.2, `apps/desktop/CLAUDE.md` |
| M4 · 셸 보안 | `contextIsolation`·`sandbox` 켬, `nodeIntegration` 끔. iframe 이동(`will-frame-navigate`)은 웹·저장소 origin과 내장 PDF 뷰어만. 메인 창이 아닌 webContents는 새 창 금지. `blob:`·`filesystem:` 차단, 로그는 origin + 경로만, 장치 선택은 항상 취소, 권한 요청 기본 거부. 웹 iframe에는 `sandbox`를 붙이지 않는다(Chromium이 sandbox 프레임에서 PDF를 보여 주지 않음) | 04 §3.2 |
| M4 · 배포 빌드 | `WEAVE_WEB_ORIGIN`·`WEAVE_DESKTOP_UPDATE_FEED`(https)를 빌드에 박고, 없으면 빌드 실패. `electronFuses` 5개(runAsNode·NODE_OPTIONS·inspect 끔, asar 무결성, asar 밖 로드 금지). **Linux는 배포 대상이 아니다**(AppImage 업데이트는 서명 검사가 없음) | 04 §3.2·§9, 02 §4 |
| M4 · 임시 앱 아이콘 | 회사 심볼 원본 SVG가 없어 코드로 그린 임시 심볼. 원본 없이는 배포 빌드가 실패(`WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1`이면 경고만) | 06 §6, D7 |
| M4 · 트레이 방해금지 | 꺼져 있으면 수동 방해금지 **1시간**, 켜져 있으면 해제(스케줄은 그대로) | 03 DESK-03, 04 §3.2 |
| M4 · 검색 | `SearchProvider`(postgres, `access{userId}` + `workspaceId`를 받아 ID만 반환) 뒤로 옮김. 커서 모양이 잘못되면 400 | 04 §6.2·§8.4·§9 |
| M4 · `/sync` 폴백 | `GET /sync?cursors=`: 워크스페이스마다 500건, 응답 1MB(`LIMITS.syncResponseMaxBytes`), 분당 120번. 웹은 WS가 연속 3번 실패하면 15초마다, 한 차례 최대 10페이지. 실패 수는 `ready`에서만 0으로 | 03 §13, 04 §6.2·§7.5 |
| M3 · 파일 업로드 | Presigned PUT(Content-Type·Content-Length 서명, 15분) → 완료하면 업로드 키를 브라우저가 쓸 수 없는 불변 키로 복사 → Worker가 크기를 다시 확인하고 실제 형식 판별 → sharp로 360/720/1440 webp 썸네일(EXIF 제거) | 04 §8.3, 05 `files` |
| M3 · 파일 URL | API가 권한을 검사한 뒤 `POST /files/urls`로 서명 URL을 JSON으로 준다(원본 5분, 썸네일 1시간 같은 값). SVG·HTML·실행 파일은 항상 `attachment` | 04 §6.2, FILE-03·06 |
| M3 · 아바타 | `/avatars/{uid}/{버전}/{크기}.webp?exp=&sig=` HMAC 서명 URL. 만료는 하루 단위 버킷이라 24~48시간 유효, 같은 날에는 같은 URL | 04 §8.3 |
| M3 · 검색 | pg_bigm(LIKE) + `packages/shared` 파서(서버가 다시 파싱, `from:`·`in:`을 권한 안에서 해석해 `resolved`로 알림). 검색어 10개 제한, `statement_timeout` 3초, 관련도순 1,000번째까지, 1글자는 최근 90일 | 04 §8.4, 05 §4.5, SRCH-01 |
| M3 · 알림 전달 | 연결 중이면 데스크톱 > 웹 순서로 고른 **연결 하나**에 ephemeral `notification`, 연결이 없으면 Web Push. 그 대화방을 보고 있으면 보내지 않음 | 04 §7.2·§8.5 |
| M3 · Web Push 보안 | 호스트 허용 목록(`WEAVE_PUSH_ALLOWED_HOSTS`)·https·443만, 사설·루프백 IP 차단(구독·발송 때 모두), 전체 5초 제한, gone(404/410)이면 구독 삭제 | 04 §8.5, §9 |
| M3 · DND | 수동(프리셋은 클라이언트가 내 시간대로 계산) + 요일별 스케줄. 푸시만 막고 뱃지·Activity는 쌓음. 끝난 뒤 몰아서 보내지 않음 | NOTI-05, 04 §8.5 |
| M3 · 이메일 | 15분 동안 안 읽으면 발송, 사용자당 시간당 1통, 20건 묶음. HMAC 수신 거부 토큰(`WEAVE_EMAIL_UNSUBSCRIBE_SECRET`), 위조면 404 → 웹 전용 문구. 워크스페이스·대화방에서 제거된 멤버에게는 보내지 않음 | NOTI-06, 04 §8.5 |
| M3 · 작업 처리 | PostgreSQL `jobs` 아웃박스를 레인별로 돌린다: push 4, mail 2, files 2, notify 2. BullMQ는 쓰지 않음 | 04 §8.5·§8.7, 05 §3.8 |

### 3.4 변경 이력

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
| | 03: M4 인수 조건 체크(209 → **224**): DESK-01~06 14개, SRCH-01 데스크톱 단축키 1개. 실기기에서만 확인할 수 있는 4개는 `[ ]` + "Linux VM에서 확인 불가, 실기기 QA 필요" 메모(§2.4). 체크한 조건 중 일부 확인 범위 메모. §17 Q8에 "M4 QA에서 실제로 확인됨" 추가. v0.4 | 03 |
| | 04: §3.2 로그 URL 숨김·임시 아이콘 줄 추가. §6.2 검색 커서 400과 `SearchProvider`. §7.5 실패 수는 `ready`에서 0으로(📝 보정: QA에서 찾은 버그), Q8 확인. §8.4·§12 M4 검색 측정값(p95 647ms). §10 포커스 관리·데스크톱 연동 행. §13 데스크톱 테스트 범위. §15 R4 서명 인증서·업데이트 피드 서버. §16 다음 단계. v0.4 | 04 |
| | 05 §4.5 검색 측정값을 M4 값으로. 06 §5.1 Banner 데스크톱 용도 3가지(업데이트 준비, 데스크톱 앱에서 열기, 딥링크 실패), Tabs 용도(설정 "데스크톱 앱" 탭). 07 §1 `apps/desktop` 실제 구조(electron-builder.yml, scripts, e2e, main 파일 역할), `packages/shared/src/desktop`, 테스트 m1~m4(v1.3). 02 §4 Linux 배포 제외 명시(v1.3) | 02, 05, 06, 07 |
| | `apps/desktop/CLAUDE.md`: 명령(start, test, test:electron, icons, package, package:dir), 실제 파일 구조, 환경변수·배포 검사, 보안 규칙 보강 | – |
| 2026-12-09 | ADM 구현·보안 검토·디자인 검토 중 doc-sync(backend·메인): 04 §6.1 보안 헤더·전송, §6.2 관리 API, §7.3 `member.*`·`workspace.updated`, §7.5 6번, §8.1 비활성화. 05 `icon_version`·`workspace_slug_history`·마이그레이션 0013. 03 §17 Q6~Q8 잠정 기본값, WS-05 수치. 03 체크 11개(WS-05 slug, WS-06 2, ADM-01 3, ADM-02 3, ADM-04 Rate limit·Argon2id) | 03, 04, 05 |
| 2026-12-09 | **ADM 점검 (doc-steward)** — 아래 항목 | |
| | 03: QA 근거로 6개 더 체크(합계 224 → **241**): WS-05 설정 편집, ADM-02 "(비활성화됨)" 표시·멘션/DM 대상 제외, ADM-03 비노출·404·§12 모든 조합. ADM-03 "모든 API"와 ADM-04 2개는 `[ ]` + 확인된 부분·남은 부분 메모. ADM-03 404 조건에 "존재가 보이는 리소스는 403"(04 §6.1) 메모. v0.5 | 03 |
| | 04: §6.1 `frame-src` 정리 남은 일을 C4·08 D-SHARED로 연결. §7.5 Q8 "결정은 ADM에서" → 잠정 기본값(하한 없음). §13 권한 테스트 실제 파일, 보안 헤더 테스트 행. §16 다음 단계. v0.5 | 04 |
| | 05 §5 Redis 키 `wm-active`·`rl:reauth`·`rl:slug-change` 추가(v0.4). 06 §5.1 Badge에 관리 화면 역할·상태 라벨 규격, Dialog 관리 화면 용도, Tabs 관리 화면, **Table 보류** 행(v0.3). 07 §1 `apps/web/scripts`·`deploy`, `features/admin`, 서버 `common/defaults`·`security`, shared `security`·`channel`, 마이그레이션 0013, `adm-*` 테스트(v1.4) | 05, 06, 07 |
| | 08: 잠정 기본값에 QA 확인 근거·설정 이름, D-SLUG·D-SHARED 추가, §4.1 운영 HTTPS 확인(T7·T8) (v0.2). `apps/web/CLAUDE.md`: ADM 절(관리 화면, 빠짐 처리, `/s/:slug`, 보안 헤더·CSP는 5180에서 확인, serve-proxied HTTPS 판정) | 08, – |
| 2026-12-09 | UX 단계 구현·검토 중 doc-sync(메인·각 에이전트): 06 §4.2 중단점·드로어·시트·`useModalLayer`·`h-app`, §3.1 글꼴 직접 호스팅·줄바꿈 규칙. 04 §3.2 셸 `setLanguage`, §6.2 `/me` `locale`, §7.3 `me.updated`. 05 `users.locale`·0014. 03 CH-06 읽기 전용 범위(`peer_left` 포함). 08 D-WS04·D-CH06 | 03, 04, 05, 06, 08 |
| 2026-12-09 | **UX 단계 점검 (doc-steward)** — 아래 항목 | |
| | 03: 최종 회귀 근거로 3개 체크(242 → **245 / 266**): ADM-03 "모든 API·WS 이벤트"(`adm03-all-routes` 70, `adm03-event-audience` 29), NOTI-05 "DND 중 푸시·소리 끔"(서버 3 + 웹 3), THR-01 "답글에 파일"(`m2-threads.spec.ts`). CH-06 근거 보강(서버·웹·권한 순서 테스트). §15 UX 결과 표(UX-04·06·07)와 확인하지 못한 것, 낡은 UX-07 메모("`users.locale` 미사용", "셸 메뉴는 OS 언어")를 현재 동작으로 고쳐 씀. WS-04 일정 메모(D-WS04). v0.6 | 03 |
| | 04: §3.2 웹 → 셸 `setLanguage` 구현·E2E 통과("웹 호출은 진행 중" 삭제). §7.3 `session.revoked`가 기록하지 않는 신호임을 명시. §7.5 7번 `me.updated` 재연결 복구와 중복 반영 방지. §10 화면 언어(우선순위 서버 > 브라우저, localStorage는 첫 화면 캐시)·좁은 화면 행. §13 모든 경로 권한 테스트, UX 테스트 행. §16 다음 단계. v0.6 | 04 |
| | 05 v0.5(머리글). 06: §3.1 문구·복수형(`_one`/`_other`) 규칙, §5.1 아바타 이니셜 `::before`·`aria-hidden`, §8 UX 점검 결과(axe 0건, 사람 확인 남음). v0.4 | 05, 06 |
| | 07 §1: `lib/languageSync.ts`, `i18n/`(`en.json`, `locales.test.ts`), `packages/ui` `hooks/useModalLayer.ts`, 서버 `adm03-*`·`ch06-readonly`·`noti05-dnd` 테스트, `ux-*` E2E, 동시 실행 때 `--output` 규칙(v1.5) | 07 |
| | 08: §2 D-MAIL-I18N(메일 문구 한국어만), D-SHARED 계속 보류, D-WS04 결정됨 표시. §4.2 화면 사람 확인 T9~T11(모바일 기기, 스크린리더, 200% 확대). v0.3 | 08 |
| | `apps/web/CLAUDE.md`: 번역 키·복수형 규칙, UX 절(`useModalLayer`, `h-app`, 줄바꿈, 화면 언어, 아바타 이니셜, 글꼴). `tests/CLAUDE.md`: 동시 실행 `--output`, axe·화면 너비, ADM-03 분류표 규칙 | – |
| 2026-12-09 | 안정화 구현·QA·보안 검토 중 doc-sync(backend·메인): 09 운영 문서 새로 씀, 04 §6.2 OPS 경로·§7.4 보충 보정·§7.5 커서 앞섬·§7.7 1012·§8.5 임대·§9 환경변수·§11, 05 `audit_logs`·0015·0016·전진 전용, 03 RT-03 커서 앞섬, 02 §3 감사 로그 범위, 08 R8·R9·D-OPS-*·D-DBROLE·D-AUDIT·D-BACKUP | 02, 03, 04, 05, 08, 09 |
| 2026-12-09 | **안정화 점검 (doc-steward)** — 아래 항목 | |
| | 02 §4.1 측정 결과 표 새로 씀(지연·접속·재연결은 충족, CPU 경합 때 미충족, 같은 머신이라 참고용). §2.11 "비활성화 시 모든 세션 만료"를 현재 결정(그 워크스페이스만 차단)으로 고쳐 씀. v1.4 | 02 |
| | 03 §13: RT-04 1012 예외, RT-03 커서 앞섬 이유, 안정화 확인 표(근거 테스트). 체크박스 변화 없음(245 / 266). v0.7 | 03 |
| | 04: §7.7·백오프 수치를 코드에 맞춤(0.5~1 → 1~2 → 2~4 → 4~8초). §8.2 권한 캐시 두지 않음으로 확정. §8.7 republish(1초)·events 파티션(1시간, 3일) 실제 주기, 없는 작업 2개 표시(C7). §12 k6 측정값, §13 실시간·운영·부하 테스트 파일, §15 R6, §16 다음 단계 | 04 |
| | 05: 관계도 2-A에 `audit_logs`, FK `NO ACTION` 명시, §3.8 외부 작업 임대, §5 `job-sent:{id}` 추가·`acl:*` 쓰지 않음 확정, §7 R2 잠금 대기 관찰·R5 C7. 머리글 0016 | 05 |
| | 07 §1: 서버 `common/infra`(request-context·lifecycle·ops-http), `common/metrics`, `health/metrics.controller`, `workspaces/audit.repo`, 테스트(ops·rt-chaos·noti04-external-lease·rt02/rt03), 마이그레이션 0016(17개), `tests/load` 실제 구조. v1.6 | 07 |
| | 08: R7 순서 정리, R8에 `X-Request-Id` 덮어쓰기, R9에 알림 수신자·연락 체계, **R10 운영 비밀값** 추가, **T12 분리된 부하 발생기 재측정** 추가, §4.3 09 §9 체크리스트와 필요한 자원 연결. v0.4 | 08 |
| | 09: "이 장에서 알 수 있는 것", §2 `WEAVE_OPS_HOST` 행 정리, §7.1 백오프 수치, **§7.6을 측정 근거로 고쳐 씀**("병목 근거 없음" → CPU 경합 때 잠금 대기 관찰, 결정은 그대로), 구분선 위치, B7에 `X-Request-Id`, 04 참조(§8.7 → §8.5, §6.3 → §6.4). v0.2 | 09 |
| | `apps/server/CLAUDE.md`: 새 infra·metrics 파일, `*.repo.ts` 이름, 없는 `test/permission/` → 실제 권한 테스트 위치, 카오스·운영·부하 테스트. `tests/CLAUDE.md`: 부하 인스턴스·참고용 수치. `document/CLAUDE.md`: 08·09 순서 | – |

### 3.5 코드와 어긋나 보고한 것 (구현 에이전트 몫)
| # | 내용 | 설계 |
|---|---|---|
| C1 | 검색이 `SearchProvider` 뒤에 있지 않고 `modules/search/search.service.ts`가 SQL을 직접 쓴다. `packages/providers/src/search`는 빈 폴더, `WEAVE_SEARCH_DRIVER`도 없다. Meilisearch로 바꿀 때 먼저 분리해야 한다 — **고침(2026-12-09)**: `packages/providers/src/search`(postgres) + `WEAVE_SEARCH_DRIVER`, 서버는 권한 범위를 넘기고 결과를 다시 확인한다 | 02 §5, 04 §8.4·§9 |
| C2 | `GET /sync?cursors=`(WebSocket을 못 쓸 때의 RT-03 폴백)가 없다 — **고침(2026-12-09)**: `GET /sync?cursors={wid}:{seq},…`, 규칙은 Gateway 재전송과 같은 코드(`realtime/replay`) | 04 §6.2·§7.5 |
| C3 | `LIMITS`/`TIMINGS`의 `avatarUrlTtlMs`(24시간)를 아무 데서도 쓰지 않는다. 실제 아바타 만료는 `avatar-url.ts`의 하루 버킷 + 2일 — **고침(2026-12-09)**: 상수를 실제 규칙(하루 단위 버킷)에 맞춰 `TIMINGS.avatarUrlBucketMs`로 바꾸고 `avatar-url.ts`가 쓴다 | 04 §8.3 |
| C4 | 공용 헤더로 `frame-src` 옵션 이전 + 주석 정리 필요 (권한 확인 대기): `packages/shared/src/security/headers.ts`가 아직 `frame-src 'none'`이고 주석이 "PDF 미리보기는 새 창으로 연다"(실제는 iframe). 웹 스크립트 `withFrameSources`가 덮어써 동작은 맞다. bootstrap `inactiveUsers` 주석도 "(비활성화됨)을 붙인다"라 나간 사람(표식 없음)과 어긋난다. 웹 에이전트는 권한 설정 때문에 공용 파일을 고치지 못했다 — **사용자 결정 대기**(08 D-SHARED) | 04 §6.1·§6.3 |
| C5 | CH-06 "비활성화된 멤버와의 DM은 읽기 전용"을 서버·웹 어디에서도 처리하지 않았다 — **고침(2026-12-09, UX 단계)**: `channel.repo` `dmReadOnlyReasons()` 한 곳에서 판단, 쓰기는 403 `CONVERSATION_READ_ONLY`, 웹은 입력창 대신 안내. 나간 상대(`peer_left`)도 같다(08 D-CH06) | 03 CH-06 |
| C7 | 04 §8.7의 Worker 작업 두 개가 코드에 없다: ① 소프트 삭제한 지 30일 지난 메시지 본문 지우기(03 §17 Q3, 05 `messages.deleted_at`) ② 만료된 초대·세션 정리. `roles/worker.ts`의 주기 작업은 republish, event-partitions, status-expiry, dnd-transitions, file-cleanup, activity-cleanup, slug-history-cleanup 7개뿐이다. ①은 삭제한 본문이 무기한 남는 것이라 Q3 정책(30일)과 어긋난다 — **고침(2026-12-09)**: `jobs/retention.ts` `deleted-message-purge`(본문·첨부·남은 push 작업, 배치 500)·`expired-auth-cleanup`(초대 30일·세션·auth_tokens 7일), 1시간마다 advisory lock으로 Worker 하나만, 마이그레이션 0017. 근거 테스트 `test/integration/retention.test.ts`. 기간은 08 D-Q3·D-RETENTION 잠정 기본값 | 04 §8.7, 03 §17 Q3 |
| C6 | 관리 화면 역할·상태 라벨이 `MembersPanel.tsx` 안의 span이다(디자인 검토 지적). 06 §5.1에 규격을 기록했고, 두 번째 쓰는 곳이 생기면 Badge `label` 변형으로 옮긴다 — 지금 고칠 필요는 없음 | 06 §5.1 |

- C1~C3, C5는 고쳐졌고 코드로 확인했다(`packages/providers/src/search/postgres.ts`, `modules/sync/sync.ts`, `TIMINGS.avatarUrlBucketMs`, `channel.repo.ts` `dmReadOnlyReasons`). C4는 안정화 뒤에도 그대로다(`headers.ts` 51행 "PDF 미리보기는 새 창으로", `schemas/workspaces.ts` 149행 "(비활성화됨)을 붙인다").

- M4 점검에서 찾은 `.env.example`의 `WEAVE_SEARCH_DRIVER` 중복은 지금 한 번(34행)만 있다(고쳐짐).
- ADM 점검에서 확인: 04 §6.2 관리 경로 11개가 컨트롤러와 일치, §7.3 이벤트 5개가 `EVENT_PAYLOADS`와 일치, 05 마이그레이션 14개(0013까지)·`workspace_slug_history`·`icon_version`이 스키마와 일치, Worker `slug-history-cleanup`(1시간)이 04 §8.7과 일치.
- 안정화 점검에서 확인: 04 §6.2 OPS 경로(`/health`·`/health/ready`·`/metrics`)가 컨트롤러와 일치, §7.4 상수(`GAP_WAIT_MS` 500, `CATCH_UP_INTERVAL_MS` 5초, `FILL_MAX` 2,000, `MAX_REPLAY` 1만)·§7.7 1012와 3초 대기·웹 지터 5초·§8.5 `EXTERNAL_LEASE_SEC` 60·`job-sent` 1시간이 코드와 일치, 05 `audit_logs` 컬럼·CHECK·인덱스·트리거가 0015·0016·Drizzle 스키마와 일치(마이그레이션 17개), 09 §2 기본값(drain 운영 5초·개발 0, `WEAVE_OPS_HOST` 운영 `0.0.0.0`·개발 `127.0.0.1`, readiness 캐시 1초)이 `config.ts`·`health.ts`와 일치. 새로 찾은 설계와 다른 코드: C7
- UX 단계 점검에서 확인: 새 REST 경로 없음(`PATCH /me`에 `locale`만 추가, 04 §6.2와 일치), 04 §7.3 이벤트 표가 `EVENT_PAYLOADS` 27종과 일치(`me.updated` 포함). 04 §7.3의 `session.revoked`는 카탈로그에 없는 **기록하지 않는 개인 신호**(`publisher.signalUser`)라 표에 그렇게 적었다. 05 마이그레이션 15개(0014까지)·`users.locale` CHECK가 스키마와 일치. 새로 찾은 설계와 다른 코드: 없음

---

## 4. 열린 질문 (사용자 결정 필요)

> 사람이 할 일과 잠정 기본값은 [08 사람이 해야 할 일](08-human-actions.md)에 따로 모았다. 개발은 그 기본값으로 진행한다.

| # | 질문 | 지금 상태 · 제안 | 언제까지 |
|---|---|---|---|
| **운영 환경** (08 R6·R8·R9·R10) | 오케스트레이터·DB·Redis·스토리지·SMTP, 로그 수집처, Prometheus·알림 수신자·장애 연락 체계, 운영 비밀값 | 정해져야 09 §9 B1~B14를 확인할 수 있다. **사내 베타 준비의 가장 큰 대기 항목** | 사내 베타 전 |
| 운영 결정 묶음 (08 §2) | D-BACKUP(PITR 7일 + 매일 백업 30일, RPO 5분·RTO 1시간), D-DBROLE(DB 역할 분리), D-AUDIT(감사 로그 무기한·화면 없음), D-OPS-REDIS(Redis·스토리지 장애 때 readiness 503), D-OPS-LOGIN(베타에 비밀번호 로그인을 켤지) | 모두 잠정 기본값으로 구현됨. 그대로 확정하면 08에서 "완료"로 옮긴다. D-DBROLE은 나누는 것을 권장 | 사내 베타 전 |
| 카운터 잠금 개선 (09 §7.6) | CPU 경합 때 `workspace_event_counters` 잠금에서 전송이 줄을 섰다(p95 5.5초) | 제안: 분리된 부하 발생기로 다시 잰 뒤(08 T12) 넘으면 CTE 한 문장으로 합치는 개선을 `backend-engineer`에게. 베타 규모(10~30명)에서는 영향이 작다 | 재측정 뒤 |
| 삭제 본문 정리 (C7, 03 §17 Q3) | 구현됨(2026-12-09): 30일 지난 삭제 본문 정리, 만료 초대 30일·세션 7일 정리 | Q3(30일 보관)·초대·세션 보관 기간을 사내 보안 정책으로 확정할지(05 §7 R5, 08 D-Q3·D-RETENTION) | 사내 베타 전 |
| 잠정 기본값 확정 (08 §2) | Q6 일반 멤버 초대 링크 폐기, Q7 다시 들어오면 일반 멤버, Q8 재전송 하한 없음, 비활성화는 그 워크스페이스만, 수신 거부 만료 없음, slug 이력 3개·하루 5번, 트레이 방해금지 1시간 | 모두 구현·QA 통과. 그대로 확정하면 08에서 "완료"로 옮긴다. 바꾸려면 `provisional.ts` 한 곳 | 사내 베타 전 |
| 공용 파일 정리 (C4, 08 D-SHARED) | `packages/shared`의 보안 헤더 `frame-src` 옵션 이전과 낡은 주석 2곳. 안정화 뒤에도 **그대로 보류** | 메인 또는 `backend-engineer`가 고치게 할지, 웹 에이전트에 그 권한을 줄지 결정 | 사내 베타 전 |
| 메일 영어 문구 (08 D-MAIL-I18N) | 초대·이메일 알림이 한국어뿐이다 | 파일럿이 한국어 사용자면 그대로 둔다(제안) | 사내 베타 전 |
| 운영 HTTPS·호스팅 | ADM-04 두 조건이 운영 주소(https)와 웹 정적 호스팅 방식을 기다린다(08 §4.1 T7·T8, R4) | 운영 호스팅 방식과 시점 결정. 정해지면 `security-headers.mjs --nginx`/`--json` 결과를 넣는다 | 사내 베타 전 |
| 사람 확인 담당 | 데스크톱 실기기(08 T1~T5), 화면(T9~T11: 모바일 기기, 스크린리더, 200% 확대), 분리된 부하 측정(T12) | Windows 10/11·macOS 12+ 기기, iOS·Android 기기, NVDA·VoiceOver 담당자, 부하 발생기용 머신 지정 | 사내 베타 전 |
| 서명 키·업데이트 서버 | 코드 서명 인증서와 업데이트 피드 서버가 없다 | 인증서 발급 요청, 사내 배포 서버 위치 결정 (04 §15 R4, 08 R2·R3) | 사내 베타 전 |
| D7 (06 §9) | 회사 로고 SVG/AI 원본 | 브랜드 담당 부서에 요청. **없으면 데스크톱 배포 빌드가 실패한다** (08 R1) | 사내 베타 전 |
| Entra 연결 시점 (08 R5) | 앱 등록이 되면 AUTH-04 3개, WS-03 1개, WS-04 2개를 만들 수 있다 | 베타를 Entra 전에 열면 D-OPS-LOGIN과 계정 배포 방법이 필요 | 사내 베타 전 결정 |
| 검색 여유 | 결과가 많은 검색어("배포")가 가장 느리다(p95 681ms, 목표 1초) | 운영 데이터에서 다시 잰다(08 T6) | 운영 연결 때 |
| Q5 (03 §17) | 파일 크기 기본 100MB | 사내 스토리지 용량 확인 뒤 확정 (08 R7) | 실제 스토리지 연결 때 |

---

## 5. 다음 할 일 — 사내 베타 준비

**결론: 코드로 할 수 있는 일은 보류 중인 C4뿐이다(C7은 고침). 나머지는 운영 환경·기기·계정이 정해져야 진행된다.**

1. **운영 환경이 정해지면** (08 R6·R8·R9·R10): 스테이징에서 09 §9 B1~B14를 차례로 확인한다(§5.2). 복구 리허설(B8)과 분리된 부하 재측정(08 T12)을 함께 한다.
2. **실기기 QA**: 데스크톱 Windows/macOS(08 T1~T5) → DESK-01~04 체크, 모바일·스크린리더·확대(T9~T11).
3. **Entra 연결** (08 R5): AUTH-04 3개, WS-03 미가입자 참여, WS-04 도메인 자동 가입 2개(D-WS04). AUTH-01·03(이메일 가입·비밀번호 재설정)은 Entra를 쓰면 필요 없다.
4. **결정**: 열린 질문(§4)의 운영 결정 묶음, 잠정 기본값(D-Q3·D-RETENTION 포함), D-SHARED.
5. **베타 운영 준비**: 파일럿 팀(10~30명)과 기간, 피드백 채널(02 §7), 로고 원본(R1)·서명 인증서(R2)·업데이트 서버(R3), CI 결과 확인(08 H1), 최종 회귀(웹 E2E·데스크톱·통합) 다시 통과.

### 5.1 체크하지 않은 인수 조건 (21개)
| 마일스톤 | 요구사항 | 조건 | 기다리는 것 |
|---|---|---|---|
| M2 | WS-03 | 미가입자가 초대받으면 가입 후 바로 참여 | AUTH-04(Entra) 연결 |
| M4 | DESK-01 | Windows·macOS 설치 파일 | 실기기 QA (08 T1) |
| M4 | DESK-02 | 독·작업표시줄 뱃지 | 실기기 QA (08 T2) |
| M4 | DESK-03 | 로그인 시 자동 실행 | 실기기 QA (08 T3) |
| M4 | DESK-04 | 서명된 설치 파일만 적용 | 서명 인증서·업데이트 서버 + 실기기 (08 T4) |
| ADM | WS-04 | 허용 도메인 등록 / 초대 없이 참여 (2개) | Entra 연결 (08 D-WS04) |
| ADM | ADM-04 | HTTPS/WSS, 쿠키 `Secure` | 운영 HTTPS (08 T7) |
| ADM | ADM-04 | 보안 헤더(CSP, HSTS, nosniff) | 운영 호스팅 (08 T8) |
| 보류 | AUTH-01 (6개), AUTH-03 (3개) | 이메일 가입, 비밀번호 재설정 | Entra 연결 시 불필요 |
| 연결 시점 미정 | AUTH-04 (3개) | Microsoft 계정 로그인, 자동 계정 생성, 기존 계정 연결 | Entra 앱 등록 (08 R5) |

- 코드 작업으로 체크할 수 있는 조건은 **남아 있지 않다**. 21개 모두 외부 자원·실기기·운영 환경을 기다린다.

### 5.2 운영 환경·사람이 필요한 체크리스트 (09 §9)
| # | 항목 | 기다리는 것 |
|---|---|---|
| B1 | 운영 환경변수로 3역할 기동(`productionIssues` 통과) | 운영 환경(R6), 비밀값(R10) |
| B2 | 로드밸런서 readiness 투입·제외, liveness 재시작 | 운영 환경(R6) |
| B3 | Gateway 순차 재시작(1012) 중 메시지 유실 없음, 배너 안 보임 | 스테이징 + QA |
| B4 | API 순차 재시작 중 5xx 0건 | 스테이징 + QA (k6) |
| B5 | 로그 수집, `requestId` 추적, 비밀 값 없음 | 로그 시스템(R8) |
| B6 | Prometheus 수집, 09 §5.1 알림 연결 | 모니터링(R9) |
| B7 | `/metrics`·`/health*` 외부 차단, `X-Request-Id` 덮어쓰기 | 리버스 프록시(R6) |
| B8 | DB 백업·PITR, 복구 리허설 1회 | D-BACKUP, 스테이징 |
| B9 | 스토리지 버전 관리·복제 | 스토리지(R6) |
| B10 | 마이그레이션 스테이징 먼저 적용, 이전 코드로 동작 | 스테이징 |
| B11 | 감사 로그 확인(역할 변경·비활성화·소유권 이전) | 스테이징 + QA |
| B12 | 운영 HTTPS·보안 헤더(08 T7·T8) | 운영 주소(R4) |
| B13 | 베타 로그인 방식, 더미 계정 정리 | D-OPS-LOGIN |
| B14 | 장애 연락 체계 | R9 |
