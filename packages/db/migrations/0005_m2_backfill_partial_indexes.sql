-- M2: 0004에서 추가한 컬럼 채우기 + Drizzle이 표현하지 못하는 부분 인덱스 (05 §3.4, §3.5)
-- 이 시점의 행 수가 적어서(M2 이전 개발·스테이징 데이터) 한 트랜잭션에서 채운다. 운영 데이터가 생긴 뒤라면 배치로 나눈다.

UPDATE message_mentions mm SET workspace_id = m.workspace_id
  FROM messages m WHERE m.id = mm.message_id AND mm.workspace_id IS NULL;
--> statement-breakpoint
UPDATE activities a SET channel_id = m.channel_id, thread_root_id = m.thread_root_id
  FROM messages m WHERE m.id = a.message_id AND a.channel_id IS NULL;
--> statement-breakpoint
UPDATE activities SET actor_ids = ARRAY[actor_id] WHERE actor_id IS NOT NULL AND cardinality(actor_ids) = 0;
--> statement-breakpoint
-- THR-05 스레드 읽음: 그 스레드의 내 멘션을 지운다
CREATE INDEX IF NOT EXISTS mention_inbox_thread ON mention_inbox (user_id, thread_root_id, seq)
  WHERE thread_root_id IS NOT NULL;
--> statement-breakpoint
-- NOTI-02 리액션 1시간 묶음: 같은 받는 사람·메시지·이모지의 최근 행
CREATE INDEX IF NOT EXISTS activities_reaction_group ON activities (user_id, message_id, emoji, created_at DESC)
  WHERE kind = 'reaction';
