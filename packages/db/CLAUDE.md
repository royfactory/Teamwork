# packages/db — Drizzle 스키마와 마이그레이션

설계 기준은 `document/05-erd.md`다. 테이블이나 인덱스를 바꿀 때는 `db-migration` 스킬을 쓴다.

- `src/schema/`: 도메인별 Drizzle 테이블 정의 (`accounts.ts`, `workspaces.ts`, `channels.ts`, `messages.ts`, `activity.ts`, `realtime.ts`). 공통 컬럼 헬퍼는 `_columns.ts`
- `src/events-table.ts`: `events`(파티션 테이블) 쿼리용 정의. **Drizzle Kit 대상이 아니다** (0002 SQL이 만든다)
- `src/client.ts`: `createDb(pool)` — `casing: 'snake_case'`라 TS 속성은 camelCase, 컬럼은 snake_case
- `src/migrate.ts`, `src/cli/{migrate,seed}.ts`: 마이그레이션 실행과 시드 CLI
- `src/seed/`: 결정적 시드(고정 난수). 비정규화 값(`last_seq`, `reply_count`, 읽음 위치…)을 실제 데이터와 맞게 계산해서 넣는다
- `src/testing/postgres-container.ts`: 통합 테스트용 Testcontainers (`infra/postgres` 이미지를 빌드해서 씀)
- `migrations/`: `0000_extensions`(직접 작성) → `0001_init`(Drizzle Kit 생성) → `0002_search_events`(직접 작성: pg_bigm GIN, COALESCE UNIQUE, events 파티션과 관리 함수)

## 명령
- 스키마를 바꾼 뒤: `pnpm db:generate --name=<설명>` (빌드 후 `dist/schema`를 읽는다)
- 직접 쓰는 SQL: `pnpm --filter @weave/db generate:custom --name=<설명>` → 생성된 빈 파일에 SQL 작성. 문장 사이에 `--> statement-breakpoint`
- 적용: `pnpm db:migrate` / 시드: `pnpm db:seed [-- --reset]`
- 테스트: `pnpm --filter @weave/db test:integration` (Docker 필요)

## 규칙
- PK는 UUIDv7이고 애플리케이션에서 생성한다. 시각은 `timestamptz`. enum 대신 `text + CHECK`를 쓴다 (05 §1)
- 테넌트 테이블에는 `workspace_id`를 두고, 인덱스는 `workspace_id`를 선두 컬럼으로 한다
- 아래는 Drizzle 스키마로 표현하지 않고 **SQL 마이그레이션 파일로 직접** 쓴다: `pg_bigm` GIN 인덱스, 부분 인덱스, `events` 파티션, 확장(`citext`, `pg_bigm`)
- 운영 DB에 인덱스를 추가할 때는 `CREATE INDEX CONCURRENTLY`를 별도 마이그레이션으로 만든다(트랜잭션 밖에서 실행)
- 이미 적용된 마이그레이션 파일은 고치지 않는다. 새 파일을 추가한다
- 스키마를 바꾸면 `05-erd.md`도 같은 변경으로 고친다
- 시드에 새 테이블을 넣었다면 `src/db.integration.test.ts`의 "비정규화 값 일관성" 검사에도 추가한다
- drizzle-kit이 만든 `migrations/meta/*.json`은 손으로 고치지 않는다(Prettier 대상에서도 제외됨)
