import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sessions, type Database } from '@weave/db';
import { TIMINGS } from '@weave/shared';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import { Publisher } from '../../realtime/publisher/publisher.js';

export type RevokeReason = 'logout' | 'password_reset' | 'admin' | 'reuse_detected';
export interface SessionMeta {
  clientType: 'web' | 'desktop';
  userAgent?: string | undefined;
  ip?: string | undefined;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const REVOKED_TTL_SEC = Math.ceil(TIMINGS.accessTokenTtlMs / 1000);
/** 직전 Refresh 토큰을 받아 주는 시간 (여러 탭 동시 갱신, AUTH-02) */
export const REFRESH_REUSE_GRACE_MS = 30_000;
const hashEquals = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * 세션과 Refresh 토큰 (AUTH-02, AUTH-05, 04 §8.1).
 * Refresh 토큰 = "{sessionId}.{무작위}". 세션마다 현재 토큰의 해시만 저장하고, 쓸 때마다 교체한다.
 * 이미 교체된 토큰으로 요청이 오면(재사용) 세션을 폐기한다. 단 직전 토큰은 교체 후 30초까지 받아 준다(여러 탭).
 * 로그인 방식(더미 계정 비밀번호 / 추후 Entra OIDC)과 상관없이 create()를 쓴다.
 */
@Injectable()
export class SessionService {
  private readonly redis: Redis;
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CONNECTIONS) conn: Connections,
    @Inject(Publisher) private readonly publisher: Publisher,
  ) {
    this.redis = conn.redis;
  }

  async create(
    userId: string,
    meta: SessionMeta,
  ): Promise<{ sessionId: string; refreshToken: string }> {
    const sessionId = uuidv7();
    const refreshToken = `${sessionId}.${randomBytes(32).toString('base64url')}`;
    await this.db.insert(sessions).values({
      id: sessionId,
      userId,
      familyId: sessionId,
      refreshTokenHash: sha256(refreshToken),
      clientType: meta.clientType,
      userAgent: meta.userAgent?.slice(0, 500) ?? null,
      ip: meta.ip ?? null,
      expiresAt: new Date(Date.now() + TIMINGS.refreshTokenTtlMs),
    });
    return { sessionId, refreshToken };
  }

  /**
   * 교체 성공 → 새 토큰. 실패 → null (재사용이 감지되면 세션도 폐기).
   * 여러 탭이 같은 토큰으로 거의 동시에 갱신하면 하나만 교체에 성공한다. 진 쪽이 낸 "직전 토큰"은
   * 교체 후 30초 안이면 재사용으로 보지 않고 `refreshToken: null`(쿠키는 그대로, Access만 새로)로 돌려준다.
   * 그 탭은 이긴 탭이 받은 새 쿠키를 브라우저에서 같이 쓰므로 세션은 현재 토큰 상태 그대로다.
   */
  async rotate(
    refreshToken: string,
    meta: Pick<SessionMeta, 'ip'>,
  ): Promise<{ userId: string; sessionId: string; refreshToken: string | null } | null> {
    const sessionId = refreshToken.split('.')[0] ?? '';
    if (!/^[0-9a-f-]{36}$/.test(sessionId)) return null;
    const presentedHash = sha256(refreshToken);
    const load = async () => {
      const [s] = await this.db.select().from(sessions).where(eq(sessions.id, sessionId));
      return s && !s.revokedAt && s.expiresAt >= new Date() ? s : undefined;
    };
    const s = await load();
    if (!s) return null;
    if (hashEquals(presentedHash, s.refreshTokenHash)) {
      const next = `${sessionId}.${randomBytes(32).toString('base64url')}`;
      const now = new Date();
      const updated = await this.db
        .update(sessions)
        .set({
          refreshTokenHash: sha256(next),
          prevRefreshTokenHash: s.refreshTokenHash,
          rotatedAt: now,
          lastSeenAt: now,
          ip: meta.ip ?? s.ip,
        })
        .where(
          and(
            eq(sessions.id, s.id),
            eq(sessions.refreshTokenHash, s.refreshTokenHash),
            isNull(sessions.revokedAt),
          ),
        )
        .returning({ id: sessions.id });
      if (updated.length === 1) return { userId: s.userId, sessionId: s.id, refreshToken: next };
      // 동시에 다른 요청이 먼저 교체했다: 방금 교체된 직전 토큰인지 다시 확인한다
      const fresh = await load();
      if (fresh && this.withinGrace(fresh, presentedHash))
        return { userId: fresh.userId, sessionId: fresh.id, refreshToken: null };
      return null;
    }
    if (this.withinGrace(s, presentedHash))
      return { userId: s.userId, sessionId: s.id, refreshToken: null };
    await this.revoke(s.id, s.userId, 'reuse_detected');
    return null;
  }

  private withinGrace(
    s: { prevRefreshTokenHash: string | null; rotatedAt: Date | null },
    presentedHash: string,
  ): boolean {
    return (
      !!s.prevRefreshTokenHash &&
      !!s.rotatedAt &&
      Date.now() - s.rotatedAt.getTime() <= REFRESH_REUSE_GRACE_MS &&
      hashEquals(presentedHash, s.prevRefreshTokenHash)
    );
  }

  async revoke(sessionId: string, userId: string, reason: RevokeReason): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
    await this.redis.set(`revoked:${sessionId}`, '1', 'EX', REVOKED_TTL_SEC);
    await this.publisher.signalUser(userId, { type: 'session.revoked', sessionId });
  }

  async revokeOthers(userId: string, keepSessionId: string): Promise<number> {
    const active = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          ne(sessions.id, keepSessionId),
        ),
      );
    for (const s of active) await this.revoke(s.id, userId, 'logout');
    return active.length;
  }

  /** ADM-02 비활성화: 그 사용자의 살아 있는 세션을 모두 폐기한다 (각 연결은 session.revoked로 4001) */
  async revokeAll(userId: string, reason: RevokeReason): Promise<number> {
    const active = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    for (const s of active) await this.revoke(s.id, userId, reason);
    return active.length;
  }

  async isRevoked(sessionId: string): Promise<boolean> {
    return (await this.redis.exists(`revoked:${sessionId}`)) === 1;
  }

  async list(userId: string) {
    return this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .orderBy(sessions.lastSeenAt);
  }
}
