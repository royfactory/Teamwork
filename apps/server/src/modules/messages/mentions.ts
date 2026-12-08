import { channels, messageMentions, users, workspaceMembers } from '@weave/db';
import { LIMITS, docMentions, type Doc, type DocMentions, type DocNode } from '@weave/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DbOrTx, Tx } from '../../common/db/tx.js';
import { DomainError } from '../../common/errors/domain-error.js';

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * MSG-03/04 저장하기 전에 문서의 멘션·채널 링크를 서버 기준으로 다시 쓴다.
 * - 클라이언트가 보낸 label은 믿지 않는다: 사용자 멘션은 그 워크스페이스 **활성 멤버**면 지금 이름으로 채우고,
 *   아니면 label을 지운다(렌더러가 "알 수 없는 사용자"로 표시). 알림·저장 대상에서도 뺀다
 * - 채널 링크 label은 같은 워크스페이스의 **공개 채널**일 때만 채운다(비공개 채널 이름이 비멤버에게 새지 않게)
 * - 사람 멘션은 메시지당 100명까지 (LIMITS.mentionTargetsMax)
 */
export async function prepareDoc(
  db: DbOrTx,
  wid: string,
  doc: Doc,
): Promise<{ doc: Doc; mentions: DocMentions }> {
  const raw = docMentions(doc);
  if (raw.userIds.length > LIMITS.mentionTargetsMax)
    throw new DomainError(
      'VALIDATION_FAILED',
      `한 메시지에서 ${LIMITS.mentionTargetsMax}명까지 멘션할 수 있습니다`,
    );
  const linkIds = new Set<string>();
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? [])
      if (n.type === 'channelLink') linkIds.add(n.attrs.channelId);
      else if ('content' in n) walk(n.content);
  };
  walk(doc.content);

  const names = new Map<string, string>();
  if (raw.userIds.length > 0)
    for (const r of await db
      .select({ id: users.id, name: users.name, displayName: users.displayName })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, wid),
          eq(workspaceMembers.status, 'active'),
          inArray(workspaceMembers.userId, raw.userIds),
        ),
      ))
      names.set(r.id, r.displayName ?? r.name);
  const channelNames = new Map<string, string>();
  if (linkIds.size > 0)
    for (const c of await db
      .select({ id: channels.id, name: channels.name })
      .from(channels)
      .where(
        and(
          eq(channels.workspaceId, wid),
          inArray(channels.id, [...linkIds]),
          eq(channels.type, 'public'),
        ),
      ))
      if (c.name) channelNames.set(c.id, c.name);

  const rewrite = (nodes: DocNode[]): DocNode[] =>
    nodes.map((n): DocNode => {
      if (n.type === 'mention') {
        if (n.attrs.kind !== 'user') return { type: 'mention', attrs: { kind: n.attrs.kind } };
        const label = names.get(n.attrs.userId);
        return {
          type: 'mention',
          attrs: { kind: 'user', userId: n.attrs.userId, ...(label ? { label } : {}) },
        };
      }
      if (n.type === 'channelLink') {
        const label = channelNames.get(n.attrs.channelId);
        return {
          type: 'channelLink',
          attrs: { channelId: n.attrs.channelId, ...(label ? { label } : {}) },
        };
      }
      if ('content' in n && n.content) return { ...n, content: rewrite(n.content) } as DocNode;
      return n;
    });
  const clean = { ...doc, content: rewrite(doc.content) } as Doc;
  return {
    doc: clean,
    mentions: { ...raw, userIds: raw.userIds.filter((u) => names.has(u)) },
  };
}

/**
 * MSG-03/05 message_mentions를 지금 문서에 맞춘다. 빠진 멘션은 지우지 않고 removed_at만 남겨 알림 이력을 지킨다.
 * 돌려주는 값 = **한 번도 알리지 않은** 지금 멘션(이번에 notified_at을 채운 행). 알림 작업은 이것만 받는다.
 * 그래서 편집으로 @channel을 뺐다 넣었다 해도 다시 알리지 않는다
 */
export async function syncMentions(
  tx: Tx,
  wid: string,
  messageId: string,
  m: DocMentions,
): Promise<DocMentions> {
  const rows = [
    ...m.userIds.map((userId) => ({ kind: 'user' as const, userId })),
    ...(m.channel ? [{ kind: 'channel' as const, userId: null }] : []),
    ...(m.here ? [{ kind: 'here' as const, userId: null }] : []),
  ];
  for (const r of rows)
    await tx.execute(sql`
      INSERT INTO message_mentions (message_id, kind, user_id, workspace_id)
      VALUES (${messageId}, ${r.kind}, ${r.userId}, ${wid})
      ON CONFLICT (message_id, kind, COALESCE(user_id, ${ZERO_UUID}::uuid))
      DO UPDATE SET removed_at = NULL`);
  const keep = rows.map((r) => `${r.kind}:${r.userId ?? ''}`);
  await tx
    .update(messageMentions)
    .set({ removedAt: new Date() })
    .where(
      and(
        eq(messageMentions.messageId, messageId),
        isNull(messageMentions.removedAt),
        keep.length
          ? sql`(${messageMentions.kind} || ':' || COALESCE(${messageMentions.userId}::text, '')) NOT IN (${sql.join(
              keep.map((k) => sql`${k}`),
              sql`, `,
            )})`
          : undefined,
      ),
    );
  const fresh = await tx
    .update(messageMentions)
    .set({ notifiedAt: new Date() })
    .where(
      and(
        eq(messageMentions.messageId, messageId),
        isNull(messageMentions.removedAt),
        isNull(messageMentions.notifiedAt),
      ),
    )
    .returning({ kind: messageMentions.kind, userId: messageMentions.userId });
  return {
    userIds: fresh.flatMap((f) => (f.kind === 'user' && f.userId ? [f.userId] : [])),
    channel: fresh.some((f) => f.kind === 'channel'),
    here: fresh.some((f) => f.kind === 'here'),
  };
}
