---
name: add-api-endpoint
description: 세아위브 서버(apps/server)에 REST 엔드포인트를 추가하거나 바꿀 때 사용한다. Zod 계약, 컨트롤러·서비스·리포지토리, 권한 가드, 이벤트 발행, 테스트까지 프로젝트 규칙에 맞게 만든다.
---

# REST 엔드포인트 추가

## 0. 확인
- 04 §6.2 엔드포인트 표에 경로가 있는지 확인한다. 없으면 공통 규약(04 §6.1)에 맞게 경로를 설계하고, 표에 추가한다(`doc-sync`)
- 03에서 관련 요구사항 ID와 권한 매트릭스(§12)를 확인한다

## 1. 계약: `packages/shared/src/schemas/<리소스>.ts`
```ts
export const EditMessageBody = z.object({ contentJson: TiptapDoc, });
export const EditMessageResponse = MessageDto;
export type EditMessageBody = z.infer<typeof EditMessageBody>;
```
- 필드명은 camelCase, 시각은 ISO 8601 문자열
- 목록 API는 커서 페이지네이션(`cursor`, `limit`, `nextCursor`). 메시지는 `before/after/around` seq를 쓴다
- 새 에러 코드는 `packages/shared/src/errors`에 추가한다

## 2. 서버: `apps/server/src/modules/<도메인>/`
- **컨트롤러**: 경로는 `/api/v1/workspaces/:wid/...`. 가드 순서는 인증 → 워크스페이스 멤버십(`status='active'`) → `can(actor, '<action>', resource)`. Zod 파이프로 body, query를 검증한다
- **권한 액션**: `common/permission` 정책 테이블에 액션을 추가한다. 권한이 없으면 리소스가 있는지 숨겨야 하므로 `404`
- **서비스**: 트랜잭션 안에서 도메인 쓰기 → (이벤트가 있으면) `publisher.record(tx, event)`를 마지막에 → 커밋 후 `publisher.flush()`와 작업 등록
- **리포지토리**: 모든 함수의 첫 인자는 `workspaceId`. 쿼리는 05 §4 패턴을 따른다
- **멱등성**: 생성 API는 `clientMsgId` 또는 `Idempotency-Key`를 지원할지 검토한다
- **Rate limit**: 남용될 수 있는 경로(전송, 업로드, 초대, 검색)는 `common/rate-limit` 데코레이터를 붙인다
- 응답 헤더 `X-Event-Seq`: 이벤트를 발행한 변경 API는 기록된 seq를 돌려준다

## 3. 클라이언트 훅: `apps/web/src/api/`
- TanStack Query 훅(`useEditMessage`)을 만든다. 낙관적 업데이트가 필요하면 `onMutate`에서 캐시를 고치고, 실패하면 `onError`에서 되돌린다

## 4. 테스트
- 통합 테스트(`apps/server/test/integration`): 성공, 검증 실패(400), 권한 없음(404), Rate limit(429)
- 권한 테스트: 정책 테이블에 추가하면 자동으로 생성된다. 생성됐는지 확인한다
- 이벤트를 발행한다면 `events` 행이 생기는지, 커밋 전에는 PUBLISH되지 않는지 확인한다

## 체크리스트
- [ ] 계약이 `packages/shared`에 있고 서버와 웹이 둘 다 import한다
- [ ] 가드 3단계와 정책 테이블 항목이 있다
- [ ] 모든 쿼리에 `workspaceId` 조건이 있다
- [ ] 04 §6.2 표가 최신이다
