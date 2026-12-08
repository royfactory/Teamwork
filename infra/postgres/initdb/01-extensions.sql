-- 개발 DB 초기화. 확장 생성은 마이그레이션(packages/db)에도 있지만,
-- 테스트 DB를 새로 만들 때 템플릿에서 바로 쓸 수 있도록 template1에도 만든다.
\connect template1
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_bigm;
\connect weave
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_bigm;
