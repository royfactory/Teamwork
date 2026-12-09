# 사람이 해야 할 일 (보류 목록)

> 상태: **진행 중 (v0.3)** · 2026-12-09 작성 · 2026-12-09 ADM 점검, UX 단계 점검 반영 · doc-steward가 단계마다 갱신

여기 적힌 일은 사람이 결정하거나, 계정·기기·외부 자원을 준비해야 하는 일이다. 개발은 기다리지 않고 **잠정 기본값**으로 진행한다. 잠정 기본값으로 만든 부분은 나중에 바꿀 수 있게 설정이나 한 곳의 코드로 모아 둔다. 처리하면 이 표에서 "완료"로 옮기고 관련 문서를 `doc-sync`로 고친다.

## 1. 지금 바로 (몇 분)

| # | 할 일 | 왜 사람이 해야 하나 | 방법 |
|---|---|---|---|
| – | (지금은 없음) | | |

## 2. 결정 (잠정 기본값으로 진행 중)

| # | 질문 | 잠정 기본값 (지금 구현) | 바꾸면 영향 | 관련 |
|---|---|---|---|---|
| D-Q6 | 초대 권한을 "관리자만"으로 바꾸면 일반 멤버가 이미 만든 초대는? | 일반 멤버가 만든 **초대 링크는 폐기**하고, 이메일 초대는 유지. "관리자만"인 동안 관리자를 일반 멤버로 내리면 그 사람의 링크도 폐기. **잠정 기본값 적용됨·QA 확인**(링크 410, 소유자 링크 200, `adm-ws05-settings.spec.ts`) (`revokeMemberInviteLinksWhenAdminsOnly`) | 초대 처리 한 곳 | 03 §17 Q6, WS-05 |
| D-Q7 | 나갔던 사람이 다시 들어오면 예전 역할을 돌려주나? | **일반 멤버로 초기화**. **잠정 기본값 적용됨·QA 확인**(관리자였던 사람이 `member`로 복귀, `adm-ws06-leave.spec.ts`) (`rejoinRole`) | 가입 처리 한 곳 | 03 §17 Q7, ADM-02 |
| D-Q8 | 재연결·`/sync`가 멤버가 아니던 기간의 이벤트도 보낸다. 참여 시점 하한을 둘까? | **두지 않음**(지금 동작 유지). 참여하면 과거 메시지를 읽을 수 있어 노출 위험이 낮다. **잠정 기본값 적용됨** (`replayJoinLowerBound=false`, 표시용 — 켜려면 `realtime/replay`에 하한 코드를 넣어야 한다) | 재전송 필터 한 곳(`realtime/replay`) | 03 §17 Q8, 04 §7.5 |
| D-ADM02 | 멤버를 비활성화하면 기존 연결을 어떻게 끊나? | **그 워크스페이스만 차단**: gateway가 `member.deactivated`(본인 대상)를 보낸 뒤 그 사용자의 연결에서 그 워크스페이스 구독을 뺀다(연결은 유지). 세션은 폐기하지 않는다(다른 워크스페이스는 계속 사용). 그 워크스페이스 REST는 404. 활성 워크스페이스가 하나도 남지 않으면 세션을 모두 폐기한다. 계정 수준 차단(퇴사)은 Entra(IdP) 비활성화로 한다. 비활성화된 사람이 만든 초대 링크도 폐기(`deactivationRevokesInviteLinks`). **잠정 기본값 적용됨·QA 확인**(같은 연결에서 다른 워크스페이스는 계속 동작, 활성 워크스페이스가 없으면 로그아웃, `adm-02-deactivate.spec.ts`) — `deactivationRevokesSessions=false`, `revokeSessionsWhenNoActiveWorkspace=true` | `provisional.ts` 한 곳 | ADM-02 |
| D-UNSUB | 이메일 수신 거부 링크에 만료를 둘까? | **만료 없음**(오래된 메일에서도 동작). 위조는 404. **잠정 기본값 적용됨** (`unsubscribeTokenTtlMs=null`) | `unsubscribe.ts` | NOTI-06 |
| D-DND | 트레이 "방해금지"를 켜는 시간 | **1시간**(켜져 있으면 끔) | 웹 `DesktopIntegration` 한 곳 | DESK-03 |
| D-Q5 | 파일 크기 기본값 | **100MB**(워크스페이스 설정 1~1,024MB로 변경 가능). **잠정 기본값 적용됨·QA 확인**(기본 100, 1MB로 바꾸면 업로드 전 차단, `adm-ws05-settings.spec.ts`) (`fileMaxSizeMbDefault`) | 설정 기본값 | 03 §17 Q5, WS-05 |
| D-SLUG | slug 변경 한도 | 이전 slug **최근 3개**를 30일 동안 보관(그동안 다른 워크스페이스가 못 씀), 변경은 워크스페이스당 **하루 5번**. 구현 중 결정 | `workspace.repo.ts` `SLUG_HISTORY_PER_WORKSPACE`, `SLUG_CHANGE_LIMIT` | WS-05, 05 `workspace_slug_history` |
| D-SHARED | 공용 보안 헤더 정리: `frame-src` 옵션을 `packages/shared/src/security/headers.ts`로 옮기고 낡은 주석 2곳(헤더의 "PDF 미리보기는 새 창으로", bootstrap `inactiveUsers`의 "(비활성화됨)을 붙인다" — 나간 사람은 표식 없음)을 고친다 | **보류(권한 확인 대기, UX 단계 뒤에도 그대로)**: 웹 에이전트는 권한 설정 때문에 공용 파일을 고치지 못해 웹 스크립트(`withFrameSources`)가 `frame-src`를 덮어쓴다. 동작은 맞고 QA 통과(UX 단계 5180 점검에서도 CSP 위반 0건) | 공용 파일 수정을 누가(메인·backend) 할지, 그 권한을 줄지 사용자 결정 | 04 §6.1, 00 §3.4 C4 |
| D-WS04 | WS-04 도메인 기반 자동 가입을 언제 만드나? | **Entra 연결 때로 미룸(결정됨)**(사내 IdP가 도메인·소속을 보장하므로 그때 함께 설계). MVP 11주차에는 만들지 않는다 | 03 WS-04 2개 조건은 미체크 유지 | 03 WS-04, 02 §5 |
| D-MAIL-I18N | 메일 문구(초대 메일, NOTI-06 이메일 알림)를 영어로도 보낼까? | **한국어만**(UX-07 범위 밖, 아직 하지 않음). 화면·데스크톱 셸 메뉴·서비스 워커·Web Push 일반 문구는 ko/en. 영어로 보내려면 받는 사람의 `users.locale`(null이면 한국어)로 템플릿을 고르면 된다 | 서버 메일 템플릿(`jobs/mail.ts`·초대) | 03 §15 UX-07, NOTI-06 |
| D-CH06 | 비활성화된 멤버와의 DM | **읽기 전용으로 구현**(03 CH-06 그대로). 1:1 DM만, 보내기·답글·리액션 추가·편집·첨부를 서버가 막고(403 `CONVERSATION_READ_ONLY`), 화면은 입력창 대신 안내를 보인다. 나간 멤버와의 1:1 DM도 같다(`peer_left`) | 서버 `channel.repo` `dmReadOnlyReasons()` 한 곳 | 03 CH-06 |

## 3. 외부 자원 요청 (사내 베타 전)

| # | 필요한 것 | 누구에게 | 없으면 | 관련 |
|---|---|---|---|---|
| R1 | 회사 로고 SVG/AI 원본 | 브랜드 담당 부서 | 데스크톱 **배포 빌드가 실패**한다(지금은 임시 아이콘. `WEAVE_DESKTOP_ALLOW_PLACEHOLDER_ICON=1`로만 우회) | 06 §0.3, §6, D7 |
| R2 | 코드 서명 인증서: Windows Authenticode, Apple 개발자 계정과 공증 | 보안·구매 | 서명 없는 빌드는 자동 업데이트를 받지 못하고 OS 경고가 뜬다. 인증서 CN을 `electron-builder.yml` `publisherName`과 맞춘다 | 04 §15 R4 |
| R3 | 데스크톱 업데이트 피드 서버(https 정적 서버) | 인프라 | 배포 빌드에 `WEAVE_DESKTOP_UPDATE_FEED`가 없으면 빌드 실패 | 04 §3.2 |
| R4 | 웹 앱 운영 주소(https)와 인증서 | 인프라 | 데스크톱 배포 빌드에 `WEAVE_WEB_ORIGIN`이 필요 | 04 §3.2 |
| R5 | Microsoft Entra ID 앱 등록(클라이언트 ID·비밀, 리디렉션 주소) | IT | 지금은 시드 더미 계정 로그인. AUTH-01/03 보류 | 02 §5 |
| R6 | 실제 스토리지(S3 호환)·메일(SMTP)·운영 DB·Redis | 인프라 | 지금은 로컬 대체재(SeaweedFS, Mailpit, docker) | 02 §5 |
| R7 | 사내 스토리지 용량 확인 | 인프라 | 파일 기본 100MB 확정 보류(D-Q5) | 03 §17 Q5 |

## 4. 실기기·운영 확인 (안정화, 11주차 ~ 운영 연결)

Linux VM에서는 확인할 수 없어 03에서 체크하지 않은 인수 조건이다. Windows 10/11, macOS 12+ 기기와 담당자가 필요하다.

| # | 확인할 것 | 03 조건 |
|---|---|---|
| T1 | Windows/macOS 설치 파일, 서명·공증, 실제 빌드에서 퓨즈 적용 | DESK-01 |
| T2 | 독·작업표시줄 뱃지 표시, macOS 독 튀기기 | DESK-02 |
| T3 | 로그인 시 자동 실행 OS 등록 | DESK-03 |
| T4 | 서명된 설치 파일만 업데이트로 적용 (R2·R3 필요) | DESK-04 |
| T5 | `saeaweave://` 스킴 OS 등록과 실제 알림 센터 클릭 | DESK-05, DESK-02 |
| T6 | 운영 데이터 규모에서 검색 p95 재측정(지금 100만 건 647ms) | SRCH-01 |

### 4.1 운영 HTTPS 확인 (운영 연결 때, R4·R6 필요)

개발 VM에서는 CloudFront HTTPS 경로가 이 VM에서 403이라 확인하지 못했다(`x-forwarded-proto: https`로 흉내만 냈다). 운영 주소가 생기면 확인하고 03에 체크한다.

| # | 확인할 것 | 03 조건 |
|---|---|---|
| T7 | 운영 주소에서 HTTPS/WSS만 쓰는지(http 접속은 https로), Refresh 쿠키에 `Secure`가 붙는지(개발은 `WEAVE_COOKIE_SECURE=false`), 운영 기동 검사(`config.ts`: https 아닌 주소·`Secure` 끔·`WEAVE_EXTRA_WEB_ORIGINS` 설정이면 기동 거부)가 실제 배포 설정에서 통과하는지 | ADM-04 "모든 통신은 HTTPS/WSS…" |
| T8 | 운영 호스팅(nginx 또는 CloudFront 응답 헤더 정책)에 `security-headers.mjs --nginx`/`--json` 결과를 넣고 CSP·nosniff·HSTS가 붙는지, API 응답에 HSTS(운영 전용)가 붙는지, 브라우저 CSP 위반 0건인지 | ADM-04 "보안 헤더(CSP, HSTS, X-Content-Type-Options)" |

### 4.2 화면 사람 확인 (UX, 안정화 11주차)

UX 단계는 자동 검사(axe-core, Playwright 360·767·1280px)로 확인했다. 아래는 사람이 실제 기기·보조기술로 봐야 한다(03 §15 메모).

| # | 확인할 것 | 관련 |
|---|---|---|
| T9 | 실제 모바일 기기: iOS Safari·Android Chrome에서 키보드가 올라올 때 작성기가 가려지지 않는지(`h-app`·`visualViewport`), 드로어·스레드 시트 열기·닫기, 가로·세로 전환 | UX-04, 06 §4.2 |
| T10 | 실제 스크린리더 청취: NVDA(Windows)·VoiceOver(macOS·iOS)로 메시지 목록 새 메시지 낭독, 사이드바 안 읽음, 대화상자·드로어 포커스, 읽기 전용 DM 안내 | UX-06, 06 §8 |
| T11 | 브라우저 200% 확대에서 가로 스크롤 없이 쓸 수 있는지(06 §8 마지막 항목) | UX-06 |

## 5. 완료

| # | 할 일 | 처리 |
|---|---|---|
| H1 | GitHub 푸시 | 2026-12-09 사용자가 VS Code 터미널에서 푸시(`d8ded5d..e68810a`). Claude 셸은 VS Code 로그인 연결이 없어 푸시할 수 없다 → 앞으로도 푸시는 VS Code 터미널·소스 제어에서 한다. CI 결과 확인은 남음 |
