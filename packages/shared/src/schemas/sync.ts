import { z } from 'zod';

// RT-03 델타 동기화 REST 폴백 (04 §6.2·§7.5). WebSocket을 쓸 수 없을 때(프록시 문제 등) 쓴다.
// 규칙은 WS subscribe 재전송과 같다: 활성 멤버인 워크스페이스만, 현재 멤버십으로 거르고,
// 나 자신이 대상인 channel.member_joined/left는 현재 멤버십과 무관하게 준다. 보관 기간(48시간) 밖이거나 1만 건을 넘거나, 커서가 서버 seq보다 앞서면(복구·장애 조치) resyncRequired.

/** 요청 한 번에 보낼 수 있는 워크스페이스 커서 수 */
export const SYNC_CURSORS_MAX = 100;
/** 응답 한 번에 워크스페이스마다 살펴보는 이벤트 수 (넘으면 hasMore → 받은 cursor로 다시 요청) */
export const SYNC_PAGE_SIZE = 500;

const CURSOR_ITEM = /^([0-9a-f-]{36}):(\d{1,15})$/i;

/** `{ wid: seq }` → `wid:seq,wid:seq` (GET /sync?cursors=) */
export const formatSyncCursors = (cursors: Record<string, number>) =>
  Object.entries(cursors)
    .map(([wid, seq]) => `${wid}:${seq}`)
    .join(',');

/**
 * GET /sync?cursors=<wid>:<seq>,<wid>:<seq>
 * 커서를 보내지 않은 워크스페이스는 지금 위치(lastSeq)만 알려 준다(WS subscribe와 같다)
 */
export const SyncQuery = z.object({
  cursors: z
    .string()
    .max(SYNC_CURSORS_MAX * 60)
    .optional()
    .transform((raw, ctx) => {
      const out: Record<string, number> = {};
      if (!raw) return out;
      const items = raw.split(',').filter(Boolean);
      if (items.length > SYNC_CURSORS_MAX) {
        ctx.addIssue({ code: 'custom', message: `커서는 ${SYNC_CURSORS_MAX}개까지` });
        return z.NEVER;
      }
      for (const item of items) {
        const m = CURSOR_ITEM.exec(item);
        if (!m || !z.uuid().safeParse(m[1]).success) {
          ctx.addIssue({ code: 'custom', message: '커서 형식은 <workspaceId>:<seq>' });
          return z.NEVER;
        }
        out[m[1]!.toLowerCase()] = Number(m[2]);
      }
      return out;
    }),
});
export type SyncQuery = z.input<typeof SyncQuery>;

/** WS `event` 프레임과 같은 모양 (클라이언트가 같은 처리기로 반영한다) */
export const SyncEvent = z.object({
  t: z.literal('event'),
  wid: z.uuid(),
  seq: z.number().int().positive(),
  type: z.string(),
  data: z.unknown(),
});
export type SyncEvent = z.infer<typeof SyncEvent>;

export const SyncWorkspace = z.object({
  wid: z.uuid(),
  /** 권한으로 걸러진 이벤트 (seq 오름차순, 건너뛸 수 있다) */
  events: z.array(SyncEvent),
  /** 다음 요청에 보낼 커서 (살펴본 마지막 seq. 걸러진 이벤트도 지나간다) */
  cursor: z.number().int().nonnegative(),
  /** 아직 따라잡을 이벤트가 남았다 → cursor로 곧바로 다시 요청 */
  hasMore: z.boolean(),
  /** 보관 기간 밖이거나 1만 건 초과, 또는 커서가 서버보다 앞섬(복구·장애 조치) → bootstrap을 다시 불러온다 (WS resync_required). 이때 cursor는 현재 위치 */
  resyncRequired: z.boolean(),
});
export type SyncWorkspace = z.infer<typeof SyncWorkspace>;

/** 활성 멤버인 워크스페이스마다 하나. 멤버가 아닌 워크스페이스의 커서는 무시한다 */
export const SyncResponse = z.object({ workspaces: z.array(SyncWorkspace) });
export type SyncResponse = z.infer<typeof SyncResponse>;
