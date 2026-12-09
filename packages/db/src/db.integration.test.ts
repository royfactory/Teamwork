import type pg from 'pg';
import type { StartedTestContainer } from 'testcontainers';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, createPool, type Database } from './client.js';
import { runMigrations } from './migrate.js';
import * as s from './schema/index.js';
import { resetData, seed } from './seed/seed.js';
import { startPostgres } from './testing/postgres-container.js';

let container: StartedTestContainer;
let pool: pg.Pool;
let db: Database;

beforeAll(async () => {
  const pg = await startPostgres();
  container = pg.container;
  pool = createPool(pg.url, 4);
  db = createDb(pool);
});
afterAll(async () => {
  await pool?.end();
  await container?.stop();
});

const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  (await pool.query(text, params)).rows as T[];
const expectPgError = async (p: Promise<unknown>, code: string) =>
  expect(p).rejects.toMatchObject({ cause: expect.objectContaining({ code }) });
const UNIQUE = '23505';
const CHECK = '23514';

describe('마이그레이션', () => {
  it('빈 DB에 처음부터 끝까지 적용된다', async () => {
    await runMigrations(pool);
    const rows = await q<{ n: number }>(
      'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations',
    );
    expect(rows[0]!.n).toBe(18);
  });

  it('다시 실행해도 아무 일도 일어나지 않는다', async () => {
    await runMigrations(pool);
    const rows = await q<{ n: number }>(
      'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations',
    );
    expect(rows[0]!.n).toBe(18);
  });

  it('05 §2.1의 테이블 26개가 모두 있다', async () => {
    const expected = [
      'users',
      'auth_identities',
      'sessions',
      'auth_tokens',
      'push_subscriptions',
      'workspaces',
      'workspace_members',
      'workspace_allowed_domains',
      'workspace_invites',
      'invite_links',
      'workspace_slug_history',
      'channels',
      'channel_members',
      'messages',
      'message_mentions',
      'reactions',
      'files',
      'thread_followers',
      'mention_inbox',
      'activities',
      'drafts',
      'recent_searches',
      'workspace_event_counters',
      'events',
      'jobs',
      'audit_logs',
    ];
    const rows = await q<{ relname: string }>(
      "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition",
    );
    expect(rows.map((r) => r.relname).sort()).toEqual([...expected].sort());
  });

  it('citext, pg_bigm 확장이 켜져 있다', async () => {
    const rows = await q<{ extname: string }>(
      "SELECT extname FROM pg_extension WHERE extname IN ('citext','pg_bigm') ORDER BY 1",
    );
    expect(rows.map((r) => r.extname)).toEqual(['citext', 'pg_bigm']);
  });
});

describe('제약 조건', () => {
  let userId: string;
  let ws1: string;
  let ws2: string;

  beforeAll(async () => {
    userId = uuidv7();
    ws1 = uuidv7();
    ws2 = uuidv7();
    await db.insert(s.users).values({ id: userId, email: 'Constraint@Sae-A.test', name: '제약' });
    await db.insert(s.workspaces).values([
      { id: ws1, name: 'A', slug: 'ws-a', ownerId: userId },
      { id: ws2, name: 'B', slug: 'ws-b', ownerId: userId },
    ]);
  });

  it('NOTI-03 알림 키워드는 하나에 50자까지 (DB에서도 막는다)', async () => {
    await expect(
      db
        .insert(s.workspaceMembers)
        .values({ workspaceId: ws1, userId, notifyKeywords: ['가'.repeat(51)] }),
    ).rejects.toMatchObject({ cause: { code: CHECK } });
    await db
      .insert(s.workspaceMembers)
      .values({ workspaceId: ws2, userId, notifyKeywords: ['가'.repeat(50)] });
  });

  it('FILE-01 파일 용도는 attachment·avatar만', async () => {
    await expect(
      db.insert(s.files).values({
        workspaceId: ws1,
        uploaderId: userId,
        name: 'x',
        size: 1,
        storageKey: `k-${uuidv7()}`,
        purpose: 'other' as 'avatar',
      }),
    ).rejects.toMatchObject({ cause: { code: CHECK } });
  });

  const channel = (over: Partial<typeof s.channels.$inferInsert>) =>
    db
      .insert(s.channels)
      .values({ workspaceId: ws1, type: 'public', name: 'dup', createdBy: userId, ...over });

  it('이메일은 대소문자를 구분하지 않고 중복을 막는다 (citext)', async () => {
    await expectPgError(
      db.insert(s.users).values({ email: 'constraint@sae-a.TEST', name: '중복' }),
      UNIQUE,
    );
  });

  it('workspace slug는 영소문자·숫자·하이픈 3~30자만 허용한다 (WS-01)', async () => {
    await expectPgError(
      db.insert(s.workspaces).values({ name: 'X', slug: 'Bad Slug', ownerId: userId }),
      CHECK,
    );
  });

  it('CH-01 같은 워크스페이스 안에서 채널 이름은 중복될 수 없다', async () => {
    await channel({});
    await expectPgError(channel({ type: 'private' }), UNIQUE);
  });

  it('CH-01 다른 워크스페이스에서는 같은 이름을 쓸 수 있다', async () => {
    await expect(channel({ workspaceId: ws2 })).resolves.toBeDefined();
  });

  it('CH-01 대문자·공백이 들어간 이름은 DB에서도 거절한다 (정규화를 건너뛴 경우의 방어선)', async () => {
    await expectPgError(channel({ name: 'Bad Name' }), CHECK);
  });

  it('CH-06 같은 dm_key의 DM은 하나만 존재한다', async () => {
    await channel({ type: 'dm', name: null, dmKey: 'k1' });
    await expectPgError(channel({ type: 'dm', name: null, dmKey: 'k1' }), UNIQUE);
  });

  it('DM에는 이름이 없고 dm_key가 있어야 한다', async () => {
    await expectPgError(channel({ type: 'dm', name: 'x', dmKey: 'k2' }), CHECK);
    await expectPgError(channel({ type: 'dm', name: null, dmKey: null }), CHECK);
  });

  it('워크스페이스마다 #general은 하나만 있다', async () => {
    await channel({ name: 'general', isGeneral: true });
    await expectPgError(channel({ name: 'general-2', isGeneral: true }), UNIQUE);
  });

  describe('메시지', () => {
    let cid: string;
    beforeAll(async () => {
      cid = uuidv7();
      await channel({ id: cid, name: 'msgs' });
    });
    const message = (over: Partial<typeof s.messages.$inferInsert>) =>
      db
        .insert(s.messages)
        .values({ workspaceId: ws1, channelId: cid, seq: 1, userId, contentText: 'x', ...over });

    it('MSG-01 같은 clientMsgId로는 메시지가 두 번 저장되지 않는다', async () => {
      const clientMsgId = uuidv7();
      await message({ seq: 1, clientMsgId });
      await expectPgError(message({ seq: 2, clientMsgId }), UNIQUE);
    });

    it('대화방 안에서 seq는 유일하다', async () => {
      await expectPgError(message({ seq: 1 }), UNIQUE);
    });

    it('시스템 메시지는 작성자가 없고, 일반 메시지는 작성자가 있다', async () => {
      await expectPgError(message({ seq: 10, kind: 'system', userId }), CHECK);
      await expectPgError(message({ seq: 11, kind: 'user', userId: null }), CHECK);
    });

    it('MSG-01 본문은 40,000자를 넘을 수 없다', async () => {
      await expectPgError(message({ seq: 12, contentText: '가'.repeat(40_001) }), CHECK);
    });

    it('"채널에도 보내기"는 스레드 답글에만 쓸 수 있다 (THR-03)', async () => {
      await expectPgError(message({ seq: 13, alsoSendToChannel: true }), CHECK);
    });

    it('같은 메시지에 같은 사람 멘션은 한 번만 저장된다 (COALESCE UNIQUE)', async () => {
      const mid = uuidv7();
      await message({ id: mid, seq: 20 });
      await db.insert(s.messageMentions).values({ messageId: mid, kind: 'user', userId });
      await expectPgError(
        db.insert(s.messageMentions).values({ messageId: mid, kind: 'user', userId }),
        UNIQUE,
      );
      await db.insert(s.messageMentions).values({ messageId: mid, kind: 'channel' });
      await expectPgError(
        db.insert(s.messageMentions).values({ messageId: mid, kind: 'channel' }),
        UNIQUE,
      );
    });
  });
});

describe('events 파티션 (05 §3.7)', () => {
  it('오늘 이벤트는 기본 파티션이 아니라 오늘 날짜 파티션에 들어간다', async () => {
    const ws = uuidv7();
    await q(
      "INSERT INTO events (workspace_id, seq, type, audience_kind, payload) VALUES ($1, 1, 'test', 'workspace', '{}')",
      [ws],
    );
    const rows = await q<{ part: string }>(
      'SELECT tableoid::regclass::text AS part FROM events WHERE workspace_id = $1',
      [ws],
    );
    expect(rows[0]!.part).toMatch(/^events_\d{8}$/);
  });

  it('weave_ensure_event_partitions는 이미 있는 파티션을 다시 만들지 않는다', async () => {
    const rows = await q<{ n: number }>('SELECT weave_ensure_event_partitions(2) AS n');
    expect(rows[0]!.n).toBe(0);
  });

  it('weave_drop_old_event_partitions는 보관 기간이 지난 파티션만 지운다', async () => {
    await q(
      "CREATE TABLE events_20200101 PARTITION OF events FOR VALUES FROM ('2020-01-01') TO ('2020-01-02')",
    );
    const rows = await q<{ n: number }>('SELECT weave_drop_old_event_partitions(3) AS n');
    expect(rows[0]!.n).toBe(1);
    const left = await q<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_inherits WHERE inhparent = 'events'::regclass",
    );
    expect(left[0]!.n).toBe(4); // default + 오늘~2일 뒤
  });

  it('audience가 workspace가 아니면 audience_id가 필요하다', async () => {
    await expect(
      q(
        "INSERT INTO events (workspace_id, seq, type, audience_kind, payload) VALUES ($1, 1, 'x', 'channel', '{}')",
        [uuidv7()],
      ),
    ).rejects.toMatchObject({ code: CHECK });
  });
});

describe('시드와 비정규화 값 일관성', () => {
  beforeAll(async () => {
    // audit_logs는 TRUNCATE를 막는다(0016). 개발 초기화 경로(resetData)로 비운다
    await resetData(db);
    await seed(db, { messages: 2_000 });
  });

  it('channels.last_seq는 그 대화방 메시지 seq의 최댓값이다', async () => {
    const bad = await q(`SELECT c.id FROM channels c LEFT JOIN messages m ON m.channel_id = c.id
      GROUP BY c.id HAVING c.last_seq <> COALESCE(max(m.seq), 0)`);
    expect(bad).toEqual([]);
  });

  it('channels.last_unread_seq는 안 읽음으로 칠 메시지(루트·채널에도 보내기, 시스템 제외)의 최댓값이다 (04 §5.2)', async () => {
    const bad = await q(`SELECT c.id FROM channels c LEFT JOIN messages m ON m.channel_id = c.id
        AND m.kind = 'user' AND (m.thread_root_id IS NULL OR m.also_send_to_channel)
      GROUP BY c.id HAVING c.last_unread_seq <> COALESCE(max(m.seq), 0)`);
    expect(bad).toEqual([]);
  });

  it('channels.member_count는 실제 멤버 수와 같다', async () => {
    const bad =
      await q(`SELECT c.id FROM channels c LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.left_at IS NULL
      GROUP BY c.id HAVING c.member_count <> count(cm.user_id)`);
    expect(bad).toEqual([]);
  });

  it('THR-02 루트 메시지의 reply_count, last_reply_seq가 지워지지 않은 실제 답글과 같다', async () => {
    const bad = await q(`SELECT r.id FROM messages r LEFT JOIN messages m ON m.thread_root_id = r.id
      WHERE r.thread_root_id IS NULL GROUP BY r.id
      HAVING r.reply_count <> count(m.id) FILTER (WHERE m.deleted_at IS NULL)
          OR r.last_reply_seq IS DISTINCT FROM max(m.seq) FILTER (WHERE m.deleted_at IS NULL)`);
    expect(bad).toEqual([]);
  });

  it('mention_inbox에는 읽음 위치 이후의 멘션만 있다 (NOTI-01)', async () => {
    const bad = await q(`SELECT mi.message_id FROM mention_inbox mi
      JOIN channel_members cm ON cm.channel_id = mi.channel_id AND cm.user_id = mi.user_id
      WHERE mi.seq <= cm.last_read_seq`);
    expect(bad).toEqual([]);
  });

  it('MSG-03 시드 멘션은 모두 알린 것으로 표시되어 있다 (편집해도 다시 알리지 않는다)', async () => {
    const bad = await q(
      `SELECT message_id FROM message_mentions WHERE notified_at IS NULL OR removed_at IS NOT NULL`,
    );
    expect(bad).toEqual([]);
  });

  it('MSG-03 message_mentions.workspace_id는 메시지의 워크스페이스와 같고 비어 있지 않다', async () => {
    const bad =
      await q(`SELECT mm.message_id FROM message_mentions mm JOIN messages m ON m.id = mm.message_id
      WHERE mm.workspace_id IS DISTINCT FROM m.workspace_id`);
    expect(bad).toEqual([]);
  });

  it('NOTI-02 activities의 channel_id·thread_root_id는 메시지와 같고, actor_ids는 actor_count 이하다', async () => {
    const bad = await q(`SELECT a.id FROM activities a JOIN messages m ON m.id = a.message_id
      WHERE a.channel_id IS DISTINCT FROM m.channel_id OR a.thread_root_id IS DISTINCT FROM m.thread_root_id
         OR cardinality(a.actor_ids) > a.actor_count OR cardinality(a.actor_ids) = 0`);
    expect(bad).toEqual([]);
  });

  it('MSG-03 시드 메시지의 멘션 노드는 계약 형태(kind·userId)이고 message_mentions와 일치한다', async () => {
    const bad =
      await q(`SELECT mm.message_id FROM message_mentions mm JOIN messages m ON m.id = mm.message_id
      WHERE NOT (m.content_json::text LIKE '%"userId": "' || mm.user_id || '"%' OR m.content_json::text LIKE '%"userId":"' || mm.user_id || '"%')`);
    expect(bad).toEqual([]);
  });

  it('워크스페이스마다 이벤트 카운터가 있다', async () => {
    const rows = await q<{ n: number }>(
      'SELECT count(*)::int AS n FROM workspaces w LEFT JOIN workspace_event_counters c ON c.workspace_id = w.id WHERE c.workspace_id IS NULL',
    );
    expect(rows[0]!.n).toBe(0);
  });
});

describe('한글 검색 (SRCH-01, 05 §4.5)', () => {
  it('2글자 검색어로 부분 일치하는 메시지를 찾는다', async () => {
    const rows = await q<{ content_text: string }>(
      "SELECT content_text FROM messages WHERE deleted_at IS NULL AND content_text LIKE likequery('배포') LIMIT 5",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.content_text).toContain('배포');
  });

  it('검색 쿼리가 pg_bigm 인덱스(messages_search)를 탄다', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL enable_seqscan = off');
      const plan = await client.query(
        "EXPLAIN SELECT id FROM messages WHERE deleted_at IS NULL AND content_text LIKE likequery('배포')",
      );
      await client.query('ROLLBACK');
      expect(plan.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('messages_search');
    } finally {
      client.release();
    }
  });
});

describe('OPS 감사 로그 추가 전용 (0015·0016)', () => {
  it('OPS audit_logs는 UPDATE·DELETE·TRUNCATE·다른 테이블의 TRUNCATE CASCADE를 거절한다', async () => {
    const [w] = await q<{ id: string; owner_id: string }>(
      'SELECT id, owner_id FROM workspaces LIMIT 1',
    );
    await q(
      "INSERT INTO audit_logs (id, workspace_id, actor_id, action) VALUES ($1, $2, $3, 'member.role_changed')",
      [uuidv7(), w!.id, w!.owner_id],
    );
    await expect(q("UPDATE audit_logs SET action = 'member.deactivated'")).rejects.toThrow(
      /append-only/,
    );
    await expect(q('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
    await expect(q('TRUNCATE audit_logs')).rejects.toThrow(/append-only \(TRUNCATE\)/);
    await expect(q('TRUNCATE users CASCADE')).rejects.toThrow(/append-only \(TRUNCATE\)/);
    expect((await q<{ n: number }>('SELECT count(*)::int AS n FROM audit_logs'))[0]!.n).toBe(1);
    // 예외 설정을 켠 트랜잭션(여러 문장 = 한 암묵 트랜잭션) 안에서만 비울 수 있다
    await pool.query(
      "SELECT set_config('weave.allow_audit_truncate', 'on', true); TRUNCATE audit_logs",
    );
    expect((await q<{ n: number }>('SELECT count(*)::int AS n FROM audit_logs'))[0]!.n).toBe(0);
  });

  it('OPS 개발 DB 초기화(resetData)는 감사 로그를 포함해 모두 비운다', async () => {
    await resetData(db);
    expect((await q<{ n: number }>('SELECT count(*)::int AS n FROM audit_logs'))[0]!.n).toBe(0);
    expect((await q<{ n: number }>('SELECT count(*)::int AS n FROM users'))[0]!.n).toBe(0);
    // 다음 문장에는 예외가 남아 있지 않다
    await expect(q('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
  });
});
