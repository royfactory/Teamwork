-- C7 / 03 §17 Q3: 삭제 본문 정리 작업(jobs/retention.ts)용 부분 인덱스 (05 §3.4·§7).
-- 지운 메시지는 적고 본문을 지우면 messages_deleted_unpurged에서 빠지므로 인덱스가 작다.
-- Drizzle 마이그레이터는 트랜잭션 안에서 돌아 CONCURRENTLY를 쓸 수 없다. 운영 데이터가 큰 뒤라면 따로 CONCURRENTLY로 만든다(09 §6.4).
CREATE INDEX "files_message" ON "files" USING btree ("message_id") WHERE "files"."message_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX "messages_deleted_unpurged" ON "messages" USING btree ("deleted_at") WHERE "messages"."deleted_at" IS NOT NULL AND ("messages"."content_json" IS NOT NULL OR "messages"."content_text" <> '');
