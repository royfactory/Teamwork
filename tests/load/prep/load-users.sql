-- 부하 테스트용 사용자·워크스페이스·채널 (DB weave_load 전용. 개발 DB에 넣지 않는다)
-- 사용자 load0001 ~ load2000 @sae-a.test, 비밀번호는 기본 시드와 같다(alice의 해시를 복사)
-- 워크스페이스 4개(load-1 ~ load-4) × 500명 (02 §4: 워크스페이스당 500명, 전체 2,000명)
-- 워크스페이스마다: #general(500명) + fan-01 ~ fan-10 (공개, 50명씩, 사용자마다 정확히 하나)
-- 다시 실행하면 이전 load 데이터를 지우고 새로 넣는다
\set ON_ERROR_STOP on
BEGIN;
DELETE FROM channel_members WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM events WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM jobs WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM messages WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM channels WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM workspace_event_counters WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM workspace_members WHERE workspace_id IN (SELECT id FROM workspaces WHERE slug LIKE 'load-%');
DELETE FROM workspaces WHERE slug LIKE 'load-%';
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'load%@sae-a.test');
DELETE FROM users WHERE email LIKE 'load%@sae-a.test';

CREATE TEMP TABLE lu AS
SELECT i, gen_random_uuid() AS id, format('load%s@sae-a.test', lpad(i::text, 4, '0')) AS email,
       ((i - 1) / 500) + 1 AS w, (((i - 1) % 500) / 50) + 1 AS fan
  FROM generate_series(1, 2000) i;

INSERT INTO users (id, email, email_verified_at, password_hash, name)
SELECT id, email, now(), (SELECT password_hash FROM users WHERE email = 'alice@sae-a.test'),
       format('부하%s', lpad(i::text, 4, '0'))
  FROM lu;

CREATE TEMP TABLE lw AS
SELECT w, gen_random_uuid() AS id, (SELECT id FROM lu WHERE lu.w = s.w ORDER BY i LIMIT 1) AS owner
  FROM generate_series(1, 4) AS s(w);
INSERT INTO workspaces (id, name, slug, owner_id) SELECT id, format('부하 %s', w), format('load-%s', w), owner FROM lw;
INSERT INTO workspace_event_counters (workspace_id) SELECT id FROM lw;
INSERT INTO workspace_members (workspace_id, user_id, role)
SELECT lw.id, lu.id, CASE WHEN lu.id = lw.owner THEN 'owner' ELSE 'member' END FROM lu JOIN lw USING (w);

CREATE TEMP TABLE lc AS
SELECT lw.w, 0 AS fan, gen_random_uuid() AS id, lw.id AS wid, lw.owner FROM lw
UNION ALL
SELECT lw.w, f, gen_random_uuid(), lw.id, lw.owner FROM lw, generate_series(1, 10) f;
INSERT INTO channels (id, workspace_id, type, name, is_general, created_by, member_count)
SELECT id, wid, 'public', CASE WHEN fan = 0 THEN 'general' ELSE format('fan-%s', lpad(fan::text, 2, '0')) END,
       fan = 0, owner, CASE WHEN fan = 0 THEN 500 ELSE 50 END
  FROM lc;
INSERT INTO channel_members (channel_id, user_id, workspace_id)
SELECT lc.id, lu.id, lc.wid FROM lu JOIN lc ON lc.w = lu.w AND (lc.fan = 0 OR lc.fan = lu.fan);
COMMIT;

-- 매핑 출력 (prepare.sh가 CSV로 받는다): i, email, userId, wid, generalId, fanId
\copy (SELECT lu.i, lu.email, lu.id, lw.id, g.id, f.id FROM lu JOIN lw USING (w) JOIN lc g ON g.w = lu.w AND g.fan = 0 JOIN lc f ON f.w = lu.w AND f.fan = lu.fan ORDER BY lu.i) TO STDOUT WITH CSV
