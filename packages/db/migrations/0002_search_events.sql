-- Drizzle Kit으로 표현할 수 없는 객체 (05 §6). 이 파일은 직접 관리한다.

-- ── 한글 부분 일치 검색: pg_bigm GIN 인덱스 (SRCH-01, SRCH-04, 05 §4.5) ─────────
CREATE INDEX "messages_search" ON "messages" USING gin ("content_text" gin_bigm_ops) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "files_name_search" ON "files" USING gin ("name" gin_bigm_ops) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "channels_name_search" ON "channels" USING gin ("name" gin_bigm_ops) WHERE "name" IS NOT NULL;
--> statement-breakpoint

-- ── 표현식 UNIQUE (NULL을 하나의 값으로 취급) ─────────────────────────────────
CREATE UNIQUE INDEX "message_mentions_unique" ON "message_mentions"
  ("message_id", "kind", COALESCE("user_id", '00000000-0000-0000-0000-000000000000'::uuid));
--> statement-breakpoint
CREATE UNIQUE INDEX "drafts_unique" ON "drafts"
  ("user_id", "channel_id", COALESCE("thread_root_id", '00000000-0000-0000-0000-000000000000'::uuid));
--> statement-breakpoint

-- ── 실시간 이벤트 로그: 일 단위(UTC) 파티션, 48시간 보관 (05 §3.7, 04 §7.4) ─────
CREATE TABLE "events" (
  "workspace_id" uuid NOT NULL,
  "seq" bigint NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "type" text NOT NULL,
  "audience_kind" text NOT NULL,
  "audience_id" uuid,
  "payload" jsonb NOT NULL,
  "published_at" timestamptz,
  CONSTRAINT "events_audience_kind" CHECK ("audience_kind" IN ('workspace', 'channel', 'user')),
  CONSTRAINT "events_audience_id" CHECK (("audience_kind" = 'workspace') = ("audience_id" IS NULL)),
  PRIMARY KEY ("workspace_id", "seq", "created_at")
) PARTITION BY RANGE ("created_at");
--> statement-breakpoint
-- 파티션을 미리 만들지 못했을 때 INSERT가 실패하지 않도록 받아 두는 안전망
CREATE TABLE "events_default" PARTITION OF "events" DEFAULT;
--> statement-breakpoint
CREATE INDEX "events_unpublished" ON "events" ("created_at") WHERE "published_at" IS NULL;
--> statement-breakpoint

-- 오늘부터 days_ahead일 뒤까지 일 단위 파티션을 만든다. Worker cron이 매일 호출한다 (04 §8.7).
CREATE FUNCTION weave_ensure_event_partitions(days_ahead int DEFAULT 2) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  d date;
  created int := 0;
  part text;
BEGIN
  FOR i IN 0..days_ahead LOOP
    d := (now() AT TIME ZONE 'UTC')::date + i;
    part := 'events_' || to_char(d, 'YYYYMMDD');
    IF to_regclass(part) IS NULL THEN
      EXECUTE format(
        'CREATE TABLE %I PARTITION OF events FOR VALUES FROM (%L) TO (%L)',
        part, (d::timestamp AT TIME ZONE 'UTC'), ((d + 1)::timestamp AT TIME ZONE 'UTC'));
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END $$;
--> statement-breakpoint

-- keep_days일보다 오래된 일 단위 파티션을 지운다. 기본 3일(= 48시간 보관 + 여유) (05 §3.7)
CREATE FUNCTION weave_drop_old_event_partitions(keep_days int DEFAULT 3) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  dropped int := 0;
  cutoff text := 'events_' || to_char((now() AT TIME ZONE 'UTC')::date - keep_days, 'YYYYMMDD');
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    WHERE p.relname = 'events' AND c.relname ~ '^events_[0-9]{8}$' AND c.relname < cutoff
  LOOP
    EXECUTE format('DROP TABLE %I', r.relname);
    dropped := dropped + 1;
  END LOOP;
  RETURN dropped;
END $$;
--> statement-breakpoint
SELECT weave_ensure_event_partitions(2);
