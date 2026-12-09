import { hash } from '@node-rs/argon2';
import { sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from '../client.js';
import * as s from '../schema/index.js';
import {
  CHANNELS,
  EMOJIS,
  PEOPLE,
  PHRASES,
  SEED_EMAIL_DOMAIN,
  SEED_PASSWORD,
  WORKSPACES,
} from './data.js';

export interface SeedOptions {
  messages: number;
  seed?: number;
  log?: (msg: string) => void;
}

/** 결정적 난수 (mulberry32): 같은 seed면 항상 같은 데이터 */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!,
    chance: (p: number) => next() < p,
  };
}

type MessageRow = typeof s.messages.$inferInsert;

async function insertBatched<T>(rows: T[], size: number, insert: (batch: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

const doc = (parts: Array<string | { mention: string; label: string }>) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: parts.map((p) =>
        typeof p === 'string'
          ? { type: 'text', text: p }
          : { type: 'mention', attrs: { kind: 'user', userId: p.mention, label: p.label } },
      ),
    },
  ],
});

/** 테이블을 모두 비운다. 개발 DB에서만 쓴다. */
export async function resetData(db: Database): Promise<void> {
  // audit_logs는 TRUNCATE를 막는다(0016). 개발 초기화만 이 트랜잭션 안에서 예외를 켠다
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('weave.allow_audit_truncate', 'on', true)`);
    await tx.execute(sql`
    TRUNCATE users, auth_identities, sessions, auth_tokens, push_subscriptions,
      workspaces, workspace_members, workspace_allowed_domains, workspace_invites, invite_links,
      workspace_slug_history, channels, channel_members, messages, message_mentions, reactions, files,
      thread_followers, mention_inbox, activities, drafts, recent_searches, workspace_event_counters, events, jobs, audit_logs
    CASCADE`);
  });
}

export async function seed(db: Database, opts: SeedOptions): Promise<void> {
  const log = opts.log ?? (() => {});
  const r = rng(opts.seed ?? 20261208);
  const now = Date.now();
  const DAY = 86_400_000;

  // ── 사용자 ─────────────────────────────────────
  const passwordHash = await hash(SEED_PASSWORD); // Argon2id 기본값
  const users = PEOPLE.map(([handle, name, title], i) => ({
    id: uuidv7(),
    email: `${handle}@${SEED_EMAIL_DOMAIN}`,
    emailVerifiedAt: new Date(now - 60 * DAY),
    passwordHash,
    name,
    displayName: i % 3 === 0 ? name.replace(' ', '').slice(1) : null,
    title,
    ...(i === 4 ? { statusEmoji: '📅', statusText: '회의 중' } : {}),
    ...(i === 20 ? { timezone: 'Asia/Ho_Chi_Minh' } : {}),
  }));
  await db.insert(s.users).values(users);
  const nameOf = new Map(users.map((u) => [u.id, u.displayName ?? u.name]));
  log(`users: ${users.length}`);

  let messageTotal = 0;
  const perWorkspace = Math.floor(opts.messages / WORKSPACES.length);

  for (const w of WORKSPACES) {
    const members = users.slice(0, w.memberCount);
    const owner = members[0]!;
    const workspaceId = uuidv7();
    await db
      .insert(s.workspaces)
      .values({ id: workspaceId, name: w.name, slug: w.slug, ownerId: owner.id });
    await db.insert(s.workspaceMembers).values(
      members.map((m, i) => ({
        workspaceId,
        userId: m.id,
        role: i === 0 ? 'owner' : i === 1 ? 'admin' : 'member',
        joinedAt: new Date(now - 45 * DAY + i * 60_000),
      })),
    );
    await db
      .insert(s.workspaceAllowedDomains)
      .values({ workspaceId, domain: SEED_EMAIL_DOMAIN, createdBy: owner.id });
    await db.insert(s.workspaceEventCounters).values({ workspaceId });

    // ── 대화방: #general + 채널 + DM + 그룹 DM ────────
    type Conv = {
      id: string;
      type: s.ChannelType;
      name: string | null;
      topic: string | null;
      memberIds: string[];
      isGeneral: boolean;
      dmKey: string | null;
    };
    const convs: Conv[] = [
      {
        id: uuidv7(),
        type: 'public',
        name: 'general',
        topic: '모두가 함께하는 채널',
        memberIds: members.map((m) => m.id),
        isGeneral: true,
        dmKey: null,
      },
    ];
    for (const [name, type, topic] of CHANNELS[w.slug] ?? []) {
      const memberIds =
        type === 'private'
          ? members.slice(0, 6).map((m) => m.id)
          : members.filter(() => r.chance(0.7)).map((m) => m.id);
      if (!memberIds.includes(owner.id)) memberIds.push(owner.id);
      convs.push({ id: uuidv7(), type, name, topic, memberIds, isGeneral: false, dmKey: null });
    }
    const dmPairs: Array<string[]> = [
      [members[0]!.id, members[1]!.id],
      [members[0]!.id, members[2]!.id],
      [members[1]!.id, members[3]!.id],
      [members[0]!.id, members[0]!.id], // 나에게 보내는 DM (CH-06)
    ];
    for (const pair of dmPairs) {
      const ids = [...new Set(pair)].sort();
      convs.push({
        id: uuidv7(),
        type: 'dm',
        name: null,
        topic: null,
        memberIds: ids,
        isGeneral: false,
        dmKey: ids.join(':'),
      });
    }
    const groupIds = members
      .slice(0, 4)
      .map((m) => m.id)
      .sort();
    convs.push({
      id: uuidv7(),
      type: 'group_dm',
      name: null,
      topic: null,
      memberIds: groupIds,
      isGeneral: false,
      dmKey: groupIds.join(':'),
    });
    // dm_key는 05 §3.3대로 정렬한 user_id를 이은 값의 SHA-256이다
    const { createHash } = await import('node:crypto');
    for (const c of convs)
      if (c.dmKey) c.dmKey = createHash('sha256').update(c.dmKey).digest('hex');

    // ── 메시지 생성 (메모리에서 비정규화 값까지 계산) ──────
    const msgs: MessageRow[] = [];
    const mentions: Array<typeof s.messageMentions.$inferInsert> = [];
    const reactionRows: Array<typeof s.reactions.$inferInsert> = [];
    const fileRows: Array<typeof s.files.$inferInsert> = [];
    const followers = new Map<string, Set<string>>(); // rootId → userIds
    const convState = new Map(
      convs.map((c) => [c.id, { seq: 0, unreadSeq: 0, lastAt: null as Date | null }]),
    );
    const weights = convs.map((c) =>
      c.isGeneral ? 4 : c.type === 'dm' || c.type === 'group_dm' ? 1 : 2,
    );
    const totalW = weights.reduce((a, b) => a + b, 0);
    const pickConv = () => {
      let x = r.next() * totalW;
      for (const [i, c] of convs.entries()) if ((x -= weights[i]!) < 0) return c;
      return convs[0]!;
    };

    // 참여 시스템 메시지 (CH-04)
    for (const c of convs.filter((c) => c.name)) {
      const st = convState.get(c.id)!;
      st.seq += 1;
      msgs.push({
        id: uuidv7(),
        workspaceId,
        channelId: c.id,
        seq: st.seq,
        userId: null,
        kind: 'system',
        systemType: 'member_joined',
        systemData: { userIds: c.memberIds },
        contentText: '',
        createdAt: new Date(now - 30 * DAY),
      });
    }

    const count = perWorkspace;
    const span = 30 * DAY;
    const roots: Array<{ row: MessageRow; conv: Conv }> = [];
    for (let i = 0; i < count; i++) {
      const at = new Date(now - span + Math.floor((i / count) * span) + r.int(0, 30_000));
      const isReply = roots.length > 20 && r.chance(0.18);
      const conv = isReply ? null : pickConv();
      const target = isReply
        ? roots[roots.length - 1 - r.int(0, Math.min(40, roots.length - 1))]!
        : null;
      const c = conv ?? target!.conv;
      const st = convState.get(c.id)!;
      const author = r.pick(c.memberIds);
      const phrase = r.pick(PHRASES);
      const mentionRate = i > count * 0.97 ? 0.35 : 0.06; // 최근 메시지에 멘션을 더 넣어 안 읽은 멘션이 보이게 한다
      const mentioned =
        !isReply && c.memberIds.length > 2 && r.chance(mentionRate)
          ? r.pick(c.memberIds.filter((x) => x !== author))
          : null;
      const alsoSend = isReply && r.chance(0.05);
      st.seq += 1;
      const row: MessageRow = {
        id: uuidv7(),
        workspaceId,
        channelId: c.id,
        seq: st.seq,
        userId: author,
        kind: 'user',
        clientMsgId: uuidv7(),
        threadRootId: target?.row.id ?? null,
        alsoSendToChannel: alsoSend,
        contentJson: doc(
          mentioned
            ? [{ mention: mentioned, label: nameOf.get(mentioned) ?? '' }, ` ${phrase}`]
            : [phrase],
        ),
        contentText: mentioned ? `@${nameOf.get(mentioned)} ${phrase}` : phrase,
        editedAt: r.chance(0.03) ? new Date(at.getTime() + 120_000) : null,
        createdAt: at,
      };
      if (!isReply || alsoSend) {
        st.unreadSeq = st.seq;
        st.lastAt = at;
      }
      msgs.push(row);
      if (mentioned)
        mentions.push({
          messageId: row.id!,
          kind: 'user',
          userId: mentioned,
          workspaceId,
          notifiedAt: at,
        });
      if (!isReply) roots.push({ row, conv: c });

      if (target) {
        const root = target.row;
        root.replyCount = (root.replyCount ?? 0) + 1;
        root.lastReplyAt = at;
        root.lastReplySeq = st.seq;
        const parts = (root.replyParticipantIds ?? []).filter((u) => u !== author);
        root.replyParticipantIds = [...parts, author].slice(-5);
        const f = followers.get(root.id!) ?? new Set([root.userId!]);
        f.add(author);
        followers.set(root.id!, f);
      }

      // 리액션 (MSG-07)
      if (r.chance(0.15)) {
        const emojis = new Set([r.pick(EMOJIS), ...(r.chance(0.3) ? [r.pick(EMOJIS)] : [])]);
        for (const emoji of emojis)
          for (const uid of new Set(Array.from({ length: r.int(1, 4) }, () => r.pick(c.memberIds))))
            reactionRows.push({
              messageId: row.id!,
              emoji,
              userId: uid,
              workspaceId,
              createdAt: at,
            });
      }
      // 파일 (FILE-01). 메타데이터만 있고 스토리지에는 실제 파일이 없다.
      if (r.chance(0.02)) {
        const fid = uuidv7();
        const image = r.chance(0.6);
        row.hasFiles = true;
        fileRows.push({
          id: fid,
          workspaceId,
          uploaderId: author,
          messageId: row.id!,
          channelId: c.id,
          name: image ? `현장사진_${i}.jpg` : `보고서_${i}.pdf`,
          mimeDeclared: image ? 'image/jpeg' : 'application/pdf',
          mimeDetected: image ? 'image/jpeg' : 'application/pdf',
          size: r.int(50_000, 5_000_000),
          storageKey: `ws/${workspaceId}/files/${fid}/original`,
          status: 'ready',
          previewKind: image ? 'image' : 'pdf',
          ...(image ? { width: 1600, height: 1200, thumbSizes: [360, 720] } : {}),
          attachedAt: at,
          createdAt: at,
        });
      }
    }

    // ── 저장 ─────────────────────────────────────
    await db.insert(s.channels).values(
      convs.map((c) => {
        const st = convState.get(c.id)!;
        return {
          id: c.id,
          workspaceId,
          type: c.type,
          name: c.name,
          topic: c.topic,
          isGeneral: c.isGeneral,
          dmKey: c.dmKey,
          createdBy: owner.id,
          lastSeq: st.seq,
          lastUnreadSeq: st.unreadSeq,
          lastMessageAt: st.lastAt,
          memberCount: c.memberIds.length,
          createdAt: new Date(now - 30 * DAY),
        };
      }),
    );
    // 읽음 위치: 대부분 다 읽었고, 일부는 안 읽은 메시지가 남아 있다
    const memberRows = convs.flatMap((c) => {
      const st = convState.get(c.id)!;
      return c.memberIds.map((userId) => ({
        channelId: c.id,
        userId,
        workspaceId,
        lastReadSeq: r.chance(0.3) ? Math.max(0, st.unreadSeq - r.int(1, 15)) : st.seq,
        joinedAt: new Date(now - 30 * DAY),
      }));
    });
    await insertBatched(memberRows, 1000, (b) => db.insert(s.channelMembers).values(b));
    // 스레드 답글이 루트보다 먼저 들어가지 않도록 루트 → 답글 순서로 넣는다 (FK)
    const ordered = [...msgs.filter((m) => !m.threadRootId), ...msgs.filter((m) => m.threadRootId)];
    await insertBatched(ordered, 1000, (b) => db.insert(s.messages).values(b));
    await insertBatched(mentions, 1000, (b) => db.insert(s.messageMentions).values(b));
    await insertBatched(reactionRows, 1000, (b) =>
      db.insert(s.reactions).values(b).onConflictDoNothing(),
    );
    await insertBatched(fileRows, 1000, (b) => db.insert(s.files).values(b));
    const byId = new Map(msgs.map((m) => [m.id!, m]));
    const followerRows = [...followers].flatMap(([rootId, ids]) => {
      const root = byId.get(rootId)!;
      return [...ids].map((userId) => ({
        threadRootId: rootId,
        userId,
        workspaceId,
        lastReplyAt: root.lastReplyAt ?? null,
        lastReadReplySeq: r.chance(0.7) ? (root.lastReplySeq ?? 0) : 0,
      }));
    });
    await insertBatched(followerRows, 1000, (b) => db.insert(s.threadFollowers).values(b));

    // 안 읽은 멘션 → mention_inbox, activities (NOTI-01, NOTI-02)
    const readSeq = new Map(memberRows.map((m) => [`${m.channelId}:${m.userId}`, m.lastReadSeq]));
    const inbox = mentions.flatMap((mn) => {
      const m = byId.get(mn.messageId)!;
      const read = readSeq.get(`${m.channelId}:${mn.userId}`) ?? 0;
      return m.seq > read
        ? [
            {
              userId: mn.userId!,
              messageId: m.id!,
              workspaceId,
              channelId: m.channelId,
              seq: m.seq,
              createdAt: m.createdAt!,
            },
          ]
        : [];
    });
    await insertBatched(inbox, 1000, (b) => db.insert(s.mentionInbox).values(b));
    await insertBatched(
      inbox.map((x) => {
        const m = byId.get(x.messageId)!;
        return {
          workspaceId,
          userId: x.userId,
          kind: 'mention' as const,
          messageId: x.messageId,
          channelId: m.channelId,
          threadRootId: m.threadRootId ?? null,
          actorId: m.userId,
          actorCount: 1,
          actorIds: m.userId ? [m.userId] : [],
          createdAt: x.createdAt,
        };
      }),
      1000,
      (b) => db.insert(s.activities).values(b),
    );

    messageTotal += msgs.length;
    log(
      `${w.slug}: members ${members.length}, conversations ${convs.length}, messages ${msgs.length}, reactions ${reactionRows.length}, files ${fileRows.length}, unread mentions ${inbox.length}`,
    );
  }
  log(`total messages: ${messageTotal}`);
}
