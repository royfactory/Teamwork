import { Controller, Get, Inject, Injectable, Query } from '@nestjs/common';
import type { Database } from '@weave/db';
import {
  LIMITS,
  SYNC_PAGE_SIZE,
  SyncQuery,
  type SyncEvent,
  type SyncResponse,
  type SyncWorkspace,
} from '@weave/shared';
import type { AuthUser } from '../../common/auth/context.js';
import { CurrentUser } from '../../common/auth/decorators.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import { cursorsAhead } from '../../common/metrics/metrics.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import {
  admitEvent,
  loadViewerScopes,
  readEvents,
  replayStart,
  retentionLost,
} from '../../realtime/replay/replay.js';

/**
 * RT-03 델타 동기화 REST 폴백 (04 §7.5 3). WebSocket을 쓸 수 없을 때 클라이언트가 주기적으로 부른다.
 * 범위·권한 필터·resync 판정은 Gateway 재전송과 같은 코드(realtime/replay)를 쓴다.
 * 차이: 응답마다 워크스페이스당 최대 SYNC_PAGE_SIZE건, 응답 전체 이벤트 크기 LIMITS.syncResponseMaxBytes까지만 보내고(hasMore),
 * 페이지마다 **현재** 멤버십에서 다시 시작한다
 * (요청 사이에 상태를 들고 있지 않는다. 그래서 Gateway보다 더 많이 보내는 경우는 지금 멤버인 대화방뿐이다)
 */
@Injectable()
export class SyncService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async sync(userId: string, cursors: Record<string, number>): Promise<SyncResponse> {
    const scopes = await loadViewerScopes(this.db, userId);
    const workspaces: SyncWorkspace[] = [];
    // 응답 전체(모든 워크스페이스)의 이벤트 크기 예산. 다 쓰면 남은 것은 hasMore로 다음 요청에 넘긴다
    let budget: number = LIMITS.syncResponseMaxBytes;
    let sent = 0;
    for (const { wid, lastSeq, channels } of scopes) {
      const cursor = cursors[wid] ?? lastSeq;
      const resync: SyncWorkspace = {
        wid,
        events: [],
        cursor: lastSeq,
        hasMore: false,
        resyncRequired: true,
      };
      // lastSeq는 이 요청을 받은 뒤 primary에서 새로 읽은 값이다 → 'ahead'는 복구·장애 조치뿐 (replayStart 주석, 09 §6.1)
      const start = replayStart(cursor, lastSeq);
      if (start === 'ahead') cursorsAhead.inc({ path: 'sync' });
      if (start === 'resync' || start === 'ahead') {
        workspaces.push(resync);
        continue;
      }
      if (start === 'up_to_date') {
        workspaces.push({ wid, events: [], cursor, hasMore: false, resyncRequired: false });
        continue;
      }
      const rows = await readEvents(this.db, wid, cursor, lastSeq, SYNC_PAGE_SIZE);
      if (retentionLost(cursor, rows)) {
        workspaces.push(resync);
        continue;
      }
      let next = rows.length < SYNC_PAGE_SIZE ? lastSeq : rows.at(-1)!.seq;
      const events: SyncEvent[] = [];
      for (const e of rows) {
        if (!admitEvent(userId, channels, e)) continue;
        const frame: SyncEvent = { t: 'event', wid, seq: e.seq, type: e.type, data: e.data };
        const size = Buffer.byteLength(JSON.stringify(frame));
        // 예산을 넘기면 이 이벤트 앞에서 멈춘다 (응답마다 최소 한 건은 보내 진행을 보장)
        if (size > budget && sent > 0) {
          next = e.seq - 1;
          budget = 0;
          break;
        }
        budget -= size;
        sent += 1;
        events.push(frame);
      }
      workspaces.push({
        wid,
        events,
        cursor: next,
        hasMore: next < lastSeq,
        resyncRequired: false,
      });
    }
    return { workspaces };
  }
}

@Controller('sync')
export class SyncController {
  constructor(
    @Inject(SyncService) private readonly service: SyncService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /**
   * RT-03 GET /sync?cursors=<wid>:<seq>,… — 활성 멤버인 워크스페이스만 답한다(멤버가 아닌 워크스페이스 커서는 무시).
   * 이벤트 권한은 Gateway와 같은 규칙으로 거른다(ADM-03)
   */
  @Get()
  async sync(
    @CurrentUser() me: AuthUser,
    @Query(new ZodPipe(SyncQuery)) q: ReturnType<typeof SyncQuery.parse>,
  ): Promise<SyncResponse> {
    await limitWrite(this.conn.redis, 'sync', me.userId);
    return this.service.sync(me.userId, q.cursors);
  }
}
