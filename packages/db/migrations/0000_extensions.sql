-- 05 §6: 확장 기능은 첫 마이그레이션에서 켠다.
-- citext: 대소문자 구분 없는 이메일·slug·도메인 / pg_bigm: 한글 2-gram 부분 일치 검색 (SRCH-01)
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_bigm;
