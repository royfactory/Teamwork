-- NOTI-03 키워드 하나는 50자까지. CHECK에는 서브쿼리를 쓸 수 없어 IMMUTABLE 함수로 검사한다
CREATE OR REPLACE FUNCTION weave_text_array_max_len(arr text[]) RETURNS int
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT COALESCE(max(char_length(x)), 0) FROM unnest(arr) AS x $$;
--> statement-breakpoint
ALTER TABLE workspace_members
  ADD CONSTRAINT workspace_members_keyword_len CHECK (weave_text_array_max_len(notify_keywords) <= 50);
--> statement-breakpoint
-- NOTI-04 사용자별 구독 조회·상한(20개) 정리
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user_id, created_at);
--> statement-breakpoint
-- FILE-05 삭제 유예가 지난 파일 정리 (Worker cron)
CREATE INDEX IF NOT EXISTS files_deleted ON files (deleted_at) WHERE deleted_at IS NOT NULL;
