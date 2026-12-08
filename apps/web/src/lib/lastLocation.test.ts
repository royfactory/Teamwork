import { describe, expect, it } from 'vitest';
import { pickChannel, pickWorkspace, readLocation, rememberLocation } from './lastLocation';

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
};
const chans = (...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { id, isGeneral: id === 'general' }]));

describe('AUTH-02 / WS-02 마지막 위치', () => {
  it('AUTH-02 로그인 후 마지막으로 보던 워크스페이스로 간다. 없거나 나갔으면 첫 번째', () => {
    const kv = memory();
    expect(pickWorkspace('u1', ['a', 'b'], kv)).toBe('a');
    rememberLocation('u1', 'b', 'c1', kv);
    expect(pickWorkspace('u1', ['a', 'b'], kv)).toBe('b');
    expect(pickWorkspace('u1', ['a'], kv)).toBe('a');
    expect(pickWorkspace('u1', [], kv)).toBeUndefined();
  });

  it('WS-02 워크스페이스마다 마지막 대화방을 따로 기억한다', () => {
    const kv = memory();
    rememberLocation('u1', 'a', 'a-dev', kv);
    rememberLocation('u1', 'b', 'b-ops', kv);
    expect(pickChannel('u1', 'a', chans('general', 'a-dev'), kv)).toBe('a-dev');
    expect(pickChannel('u1', 'b', chans('general', 'b-ops'), kv)).toBe('b-ops');
    expect(readLocation('u1', kv).wid).toBe('b');
  });

  it('WS-02 기억한 대화방에 더 이상 접근할 수 없으면 #general로 대신한다', () => {
    const kv = memory();
    rememberLocation('u1', 'a', 'gone', kv);
    expect(pickChannel('u1', 'a', chans('x', 'general'), kv)).toBe('general');
    expect(pickChannel('u1', 'a', chans('x'), kv)).toBe('x');
    expect(pickChannel('u1', 'a', {}, kv)).toBeUndefined();
  });

  it('사용자별로 따로 저장하고, 깨진 값이나 저장소가 없어도 오류 없이 기본값을 쓴다', () => {
    const kv = memory();
    rememberLocation('u1', 'a', 'c', kv);
    expect(readLocation('u2', kv)).toEqual({ channels: {} });
    kv.setItem('weave:last-location:u3', '{broken');
    expect(readLocation('u3', kv)).toEqual({ channels: {} });
    expect(pickWorkspace('u1', ['z'], null)).toBe('z');
    expect(() => rememberLocation('u1', 'a', 'c', null)).not.toThrow();
  });
});
