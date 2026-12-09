-- OPS L1 감사 로그 TRUNCATE 차단 (직접 TRUNCATE와 다른 테이블의 TRUNCATE … CASCADE 모두. 잘린 테이블마다 트리거가 돈다).
-- 예외: 같은 트랜잭션에서 weave.allow_audit_truncate = 'on'을 켠 경우(개발 DB 초기화 resetData만).
-- 운영에서는 앱 역할에 TRUNCATE 권한이 없어야 이 예외도 쓸 수 없다(역할 분리, 09 §4.4)
CREATE OR REPLACE FUNCTION weave_audit_logs_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('weave.allow_audit_truncate', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'audit_logs is append-only (TRUNCATE)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION weave_audit_logs_no_truncate();
