import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { loggableError } from './loggable.js';

describe('로그 위생 (보안 검토)', () => {
  it('ADM-03 쿼리 오류 로그에는 SQL·params(본문, 이메일)를 남기지 않고 원인의 code/message만 남긴다', () => {
    const cause = Object.assign(new Error('duplicate key value violates unique constraint "x"'), {
      code: '23505',
      detail: 'Key (email)=(alice@sae-a.test) already exists.',
    });
    const err = new DrizzleQueryError(
      'insert into "messages" ...',
      ['비밀 본문', 'alice@sae-a.test'],
      cause,
    );
    const logged = JSON.stringify(loggableError(err));
    expect(logged).not.toContain('비밀 본문');
    expect(logged).not.toContain('alice@sae-a.test');
    expect(logged).not.toContain('insert into');
    expect(loggableError(err)).toEqual({
      type: 'DrizzleQueryError',
      cause: { code: '23505', message: 'duplicate key value violates unique constraint "x"' },
    });
  });

  it('일반 오류는 이름·메시지·스택을 남긴다', () => {
    const logged = loggableError(new TypeError('boom'));
    expect(logged).toMatchObject({ type: 'TypeError', message: 'boom' });
    expect(loggableError('x')).toEqual({ type: 'string' });
  });
});
