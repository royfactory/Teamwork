---
name: db-migration
description: 세아위브 DB(packages/db)의 테이블, 컬럼, 인덱스, 제약 조건을 추가하거나 바꿀 때 사용한다. Drizzle 스키마, SQL 마이그레이션, 05-erd 문서를 함께 고치고 안전한 운영 적용 방법을 지킨다.
---

# DB 마이그레이션

## 1. 설계 확인
- `document/05-erd.md`에서 해당 테이블 정의, 인덱스, §4 쿼리 패턴을 읽는다
- 공통 규칙(05 §1): UUIDv7 PK, `timestamptz`, `text + CHECK`(enum 금지), 테넌트 테이블은 `workspace_id`를 선두 컬럼으로 한 인덱스, 소프트 삭제는 `deleted_at`
- 이 변경으로 바뀌는 쿼리가 있으면 `EXPLAIN`으로 확인할 쿼리를 적어 둔다

## 2. Drizzle 스키마: `packages/db/src/schema/<도메인>.ts`
- 컬럼, 기본값, 일반 인덱스, 외래키를 정의한다

## 3. 마이그레이션 생성
```bash
pnpm db:generate --name=<설명>          # 빌드 후 dist/schema를 읽어 migrations/NNNN_<설명>.sql 생성
pnpm --filter @weave/db generate:custom --name=<설명>   # 직접 쓰는 SQL용 빈 파일
```
- 생성된 SQL을 **직접 읽고** 의도와 같은지 확인한다(데이터 손실, 테이블 재생성 여부)
- 아래는 Drizzle이 표현하지 못하므로 SQL 파일에 직접 쓴다:
  - `pg_bigm` GIN 인덱스: `CREATE INDEX ... USING gin (content_text gin_bigm_ops)`
  - 부분 인덱스(`WHERE ...`), 표현식 UNIQUE(`COALESCE(...)`)
  - `events` 파티션
- 이미 적용된 마이그레이션 파일은 고치지 않는다

## 4. 운영 안전 규칙
| 변경 | 방법 |
|---|---|
| 큰 테이블(`messages`, `reactions`, `activities`)에 인덱스 추가 | 별도 마이그레이션에서 `CREATE INDEX CONCURRENTLY` (트랜잭션 밖) |
| NOT NULL 컬럼 추가 | 1) NULL 허용으로 추가 → 2) 백필 → 3) `SET NOT NULL` (세 단계로 나눈다) |
| 컬럼 이름 변경, 삭제 | 새 컬럼 추가 → 코드가 둘 다 쓰게 배포 → 이전 컬럼 삭제 (확장 후 축소) |
| CHECK 제약 추가 | `NOT VALID`로 추가한 뒤 `VALIDATE CONSTRAINT` |

## 5. 검증
- 빈 DB에 처음부터 끝까지 적용: `pnpm --filter @weave/db test:integration` (Testcontainers. 마이그레이션 수, 테이블 목록 테스트도 함께 고친다)
- 로컬 개발 DB: `pnpm db:migrate`
- 시드가 깨지지 않는지 확인: `pnpm db:seed`
- 바뀐 쿼리의 `EXPLAIN ANALYZE`가 의도한 인덱스를 타는지 확인(시드 1만 건 기준)

## 6. 문서
- `05-erd.md`의 테이블 표, 인덱스, 필요하면 §4 쿼리와 §5 Redis 키를 같은 변경으로 고친다
- 아키텍처 결정이 바뀌었으면 `doc-sync` 스킬로 04도 고친다
