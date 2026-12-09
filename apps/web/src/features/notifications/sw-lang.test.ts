import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// UX-07 서비스 워커의 미리보기 숨기기 대체 문구는 등록 주소 ?lang=을 따른다 (public/sw.js 표)
function loadSw(href: string) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const shown: Array<{ title: string; opts: NotificationOptions }> = [];
  const self = {
    location: { href },
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    registration: {
      scope: 'http://localhost/',
      showNotification: async (title: string, opts: NotificationOptions) => {
        shown.push({ title, opts });
      },
    },
  };
  new Function('self', readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8'))(self);
  const push = async (data: unknown) => {
    let wait: Promise<unknown> = Promise.resolve();
    handlers.push!({ data: { json: () => data }, waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  };
  return { push, shown };
}

const hidden = { v: 1, title: '#general', body: null, sound: true };

describe('UX-07 서비스 워커 문구', () => {
  it('UX-07 ?lang=en이면 영어, 없으면 한국어', async () => {
    const en = loadSw('http://localhost/sw.js?lang=en');
    await en.push(hidden);
    expect(en.shown[0]!.opts.body).toBe('You have a new message');
    const ko = loadSw('http://localhost/sw.js');
    await ko.push(hidden);
    expect(ko.shown[0]!.opts.body).toBe('새 메시지가 있습니다');
  });
});
