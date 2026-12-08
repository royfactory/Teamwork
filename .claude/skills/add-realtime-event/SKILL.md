---
name: add-realtime-event
description: 세아위브 실시간(WebSocket) 이벤트 타입을 추가하거나 바꿀 때 사용한다. 이벤트 카탈로그, audience, 커밋 후 발행, Gateway 필터, 클라이언트 반영, 재연결 복구까지 빠짐없이 처리한다.
---

# 실시간 이벤트 추가

먼저 04 §7(프로토콜)과 05 §3.7(`events`, `workspace_event_counters`)을 읽는다.

## 1. 종류 정하기
| 질문 | 기록되는 `event` | `ephemeral` |
|---|---|---|
| 놓치면 화면이 틀어지나? (메시지, 읽음 상태, 멤버십) | ✅ | |
| 잠깐 보였다 사라져도 되나? (입력 중 표시, 프레즌스) | | ✅ |
`ephemeral`은 DB에 기록하지 않고 seq도 없다. 아래 2~3단계 중 기록 관련 부분을 건너뛴다.

## 2. 계약: `packages/shared/src/events/`
- `type`은 `도메인.과거형동사`(예: `pin.added`)
- 페이로드 Zod 스키마. 클라이언트가 **추가 요청 없이** 화면에 반영할 수 있을 만큼 담는다
- `audience`: `workspace` / `channel` / `user` 중 하나. 비공개 채널 데이터는 절대 `workspace`로 보내지 않는다
- 04 §7.3 이벤트 카탈로그 표에 행을 추가한다

## 3. 서버 발행
- 도메인 서비스의 트랜잭션 안에서 `publisher.record(tx, { type, audience, payload })`를 **마지막에** 부른다(카운터 행 락을 잡는 시간을 줄이기 위해)
- 커밋 후 `publisher.flush()`가 Redis `ws:{wid}` 또는 `user:{uid}`로 PUBLISH한다. 커밋 전에 PUBLISH하지 않는다
- 워크스페이스에 속하지 않는 이벤트(`session.revoked` 같은 것)만 기록 없이 `user:{uid}`로 바로 보낸다

## 4. Gateway 필터: `apps/server/src/realtime/gateway/`
- 새 audience 규칙이 필요하면 필터 함수에 추가한다. 채널 audience는 연결의 멤버십 캐시로 판단한다
- 멤버십을 바꾸는 이벤트라면 **멤버십 캐시 갱신을 전달보다 먼저** 한다(새로 참여한 사람이 첫 이벤트부터 받게)

## 5. 클라이언트 반영: `apps/web/src/realtime/`
- 이벤트 핸들러를 등록한다. 메시지 계열은 TanStack Query 캐시를 `setQueryData`로 고치고, 사이드바·읽음 계열은 Zustand 스토어를 고친다
- **멱등하게** 만든다: 같은 이벤트를 두 번 받아도 결과가 같아야 한다(재연결할 때 다시 받을 수 있다)
- 자기 변경으로 생긴 이벤트는 `X-Event-Seq`나 `clientMsgId`로 중복 적용을 막는다

## 6. 테스트 (`apps/server/test/realtime`)
- [ ] 권한 있는 연결만 받는다(비멤버, 비활성화된 멤버는 못 받는다)
- [ ] 연결이 끊긴 동안 생긴 이벤트를 재연결 후 커서로 받는다
- [ ] PUBLISH를 일부러 빠뜨려도 Gateway가 구멍을 메운다
- [ ] 클라이언트 핸들러에 같은 이벤트를 두 번 넣어도 상태가 같다
