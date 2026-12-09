import { auditLogs, type AuditAction } from '@weave/db';
import type { Tx } from '../../common/db/tx.js';
import { currentRequestContext } from '../../common/infra/request-context.js';

/**
 * 09 §4.4 관리 감사 로그. 관리 조치와 **같은 트랜잭션**에서 남긴다(조치가 롤백되면 기록도 없다).
 * events(48시간 보관, 실시간 전달용)와 따로 둔다: 감사 기록은 오래 남아야 하고 수정·삭제가 막혀 있어야 한다.
 * details에는 바뀐 값(before/after)만 넣는다. 비밀번호·토큰·메시지 본문은 넣지 않는다
 */
export async function recordAudit(
  tx: Tx,
  workspaceId: string,
  entry: {
    actorId: string;
    action: AuditAction;
    targetUserId?: string | null;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  const ctx = currentRequestContext();
  await tx.insert(auditLogs).values({
    workspaceId,
    actorId: entry.actorId,
    action: entry.action,
    targetUserId: entry.targetUserId ?? null,
    details: entry.details ?? {},
    requestId: ctx?.requestId ?? null,
    ip: ctx?.ip ?? null,
  });
}

/** 두 객체에서 값이 바뀐 키만 before/after로 (설정 변경 감사용) */
export function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  return Object.keys(a).length ? { before: b, after: a } : null;
}
