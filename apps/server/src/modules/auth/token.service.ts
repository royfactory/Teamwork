import { Inject, Injectable } from '@nestjs/common';
import { TIMINGS } from '@weave/shared';
import { jwtVerify, SignJWT } from 'jose';
import { CONFIG } from '../../common/infra/tokens.js';
import type { Config } from '../../config.js';
import type { AuthUser } from '../../common/auth/context.js';

const ISSUER = 'sae-a-weave';

/** Access 토큰: HS256 JWT, 15분 (AUTH-02). claims: sub=userId, sid=sessionId */
@Injectable()
export class TokenService {
  private readonly key: Uint8Array;
  constructor(@Inject(CONFIG) config: Config) {
    this.key = new TextEncoder().encode(config.WEAVE_JWT_SECRET);
  }

  async signAccess(user: AuthUser, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
    const expiresAt = new Date(now.getTime() + TIMINGS.accessTokenTtlMs);
    const token = await new SignJWT({ sid: user.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.userId)
      .setIssuer(ISSUER)
      .setIssuedAt(Math.floor(now.getTime() / 1000))
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.key);
    return { token, expiresAt };
  }

  async verifyAccess(token: string): Promise<AuthUser | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
      return { userId: payload.sub, sessionId: payload.sid };
    } catch {
      return null;
    }
  }
}
