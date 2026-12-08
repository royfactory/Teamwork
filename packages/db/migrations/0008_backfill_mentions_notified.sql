-- 0007 이전의 멘션은 메시지를 보낼 때 이미 알렸다 (MSG-03). 편집으로 다시 알리지 않도록 표시해 둔다
UPDATE message_mentions mm SET notified_at = m.created_at
  FROM messages m WHERE m.id = mm.message_id AND mm.notified_at IS NULL;
--> statement-breakpoint
-- 처리기는 살아 있는 작업만 훑는다 (dead_at IS NULL)
CREATE INDEX IF NOT EXISTS jobs_due_live ON jobs (run_at) WHERE dead_at IS NULL;
