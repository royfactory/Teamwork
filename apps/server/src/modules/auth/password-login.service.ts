import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { users, type Database } from '@weave/db';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { CONNECTIONS, DB } from '../../common/infra/tokens.js';
import type { Connections } from '../../common/infra/connections.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { hit } from '../../common/rate-limit/rate-limit.js';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
const LOCK_SEC = LOCK_MINUTES * 60;

/** 이메일별 시도 카운터. 계정이 있든 없든 같은 키 규칙을 쓴다 (계정 열거 방지) */
export const loginEmailKey = (email: string) =>
  `rl:login-email:${createHash('sha256').update(email).digest('hex')}`;

/**
 * 더미 계정 이메일·비밀번호 로그인 (AUTH-02). Entra ID 연결 전까지만 쓴다.
 *
 * 잠금 판정은 argon2 검증 **전에** Redis 카운터로 원자적으로 한다: 시도마다 먼저 INCR로 자리를 잡고,
 * 5회를 넘은 시도는 검증 없이 잠금으로 본다. 그래서 동시에 많이 보내도 5번까지만 비밀번호를 확인한다.
 * 5번째 실패 시점부터 15분 잠금, 성공하면 카운터를 지운다.
 *
 * 계정 열거 방지: 없는 이메일도 같은 카운터·같은 잠금을 쓰고, 어떤 경우든 argon2 검증을 한 번 해서
 * 응답 시간을 맞추며, 오류 코드·본문이 같다.
 * (예전 users.failed_login_count / locked_until 컬럼은 더 이상 쓰지 않는다. 계정 유무에 따라 DB 쓰기가 달라지면
 * 응답 시간으로 계정 존재가 드러나기 때문이다)
 */
@Injectable()
export class PasswordLoginService {
  private dummyHash?: Promise<string>;
  private readonly redis: Redis;
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CONNECTIONS) conn: Connections,
  ) {
    this.redis = conn.redis;
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hash('weave-dummy-password');
    return this.dummyHash;
  }

  async verify(email: string, password: string): Promise<typeof users.$inferSelect> {
    const key = loginEmailKey(email);
    const attempt = await hit(this.redis, key, LOCK_SEC);
    const [u] = await this.db.select().from(users).where(eq(users.email, email));
    const locked = attempt.count > MAX_FAILED_LOGINS;
    const usable = !locked && !!u?.passwordHash;
    const ok = await verify(usable ? u!.passwordHash! : await this.dummy(), password).catch(
      () => false,
    );
    if (locked) {
      throw new DomainError('ACCOUNT_LOCKED', undefined, undefined, {
        'retry-after': String(attempt.ttl > 0 ? attempt.ttl : LOCK_SEC),
      });
    }
    if (!usable || !ok) {
      // 5번째 실패부터 15분을 다시 잰다
      if (attempt.count >= MAX_FAILED_LOGINS) await this.redis.expire(key, LOCK_SEC);
      throw new DomainError('INVALID_CREDENTIALS');
    }
    await this.redis.del(key);
    return u!;
  }

  /**
   * ADM-01 위험한 작업(소유권 이전) 전에 로그인한 사람의 비밀번호를 다시 확인한다.
   * 사용자별 15분에 5번(`rl:reauth:{uid}`)을 넘으면 429. 틀리면 403 PASSWORD_CONFIRMATION_FAILED
   * (401이 아니다: 클라이언트가 세션 만료로 오해해 로그아웃하지 않게). 비밀번호가 없는 계정(SSO)도 실패로 본다 —
   * Entra 연결 뒤에는 OIDC 재인증으로 바꾼다
   */
  async confirm(userId: string, password: string): Promise<void> {
    const attempt = await hit(this.redis, `rl:reauth:${userId}`, LOCK_SEC);
    if (attempt.count > MAX_FAILED_LOGINS)
      throw new DomainError('RATE_LIMITED', undefined, undefined, {
        'retry-after': String(attempt.ttl > 0 ? attempt.ttl : LOCK_SEC),
      });
    const [u] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId));
    const ok = await verify(u?.passwordHash ?? (await this.dummy()), password).catch(() => false);
    if (!u?.passwordHash || !ok) throw new DomainError('PASSWORD_CONFIRMATION_FAILED');
    await this.redis.del(`rl:reauth:${userId}`);
  }
}

/** ADM-04 비밀번호 해시는 Argon2id (@node-rs/argon2 기본 알고리즘). 단위 테스트가 접두어를 확인한다 */
export const hashPassword = (password: string) => hash(password);
