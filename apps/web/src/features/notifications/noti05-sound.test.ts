import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NotificationPayload } from '@weave/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showNotification } from './notifier';

// NOTI-05 "DND 중에는 모든 … 소리를 끈다" — 웹의 소리 경로
// 웹은 직접 소리를 재생하지 않는다(Audio·AudioContext 없음). 소리는 OS 알림의 `silent` 하나로만 정해진다:
//  - 연결 중: ephemeral notification → showNotification → new Notification({ silent: !sound })
//  - 연결 없음: Web Push → sw.js → registration.showNotification({ silent: !p.sound })
// DND 중에는 서버가 둘 다 보내지 않는다(apps/server/test/integration/noti05-dnd.test.ts). 여기서는 받은 sound 값이
// 두 경로에서 그대로 silent로 바뀌는지 확인한다

const W = '0190f0b6-0000-7000-8000-00000000000a';
const C = '0190f0b6-0000-7000-8000-00000000000c';
const M = '0190f0b6-0000-7000-8000-00000000000d';
const payload = (sound: boolean): NotificationPayload => ({
  wid: W,
  channelId: C,
  messageId: M,
  threadRootId: null,
  kind: 'mention',
  senderId: null,
  title: '김지은 · #배포',
  body: '배포 시작합니다',
  sound,
  tag: `m:${M}`,
  createdAt: '2026-12-09T00:00:00.000Z',
});

describe('NOTI-05 웹 OS 알림의 소리(silent)', () => {
  const made: Array<{ title: string; opts: NotificationOptions }> = [];
  beforeEach(() => {
    made.length = 0;
    class FakeNotification {
      static permission = 'granted';
      onclick: (() => void) | null = null;
      constructor(title: string, opts: NotificationOptions) {
        made.push({ title, opts });
      }
      close() {}
    }
    vi.stubGlobal('Notification', FakeNotification);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('NOTI-05 notification의 sound가 false면 silent: true로 띄운다 (소리 없음)', () => {
    showNotification(payload(false));
    expect(made).toHaveLength(1);
    expect(made[0]!.opts.silent).toBe(true);
  });

  it('NOTI-05 sound가 true면 silent: false (대조군)', () => {
    showNotification(payload(true));
    expect(made[0]!.opts.silent).toBe(false);
  });
});

describe('NOTI-05 서비스 워커 Web Push의 소리(silent)', () => {
  function loadSw() {
    const handlers: Record<string, (e: unknown) => void> = {};
    const shown: Array<{ title: string; opts: NotificationOptions }> = [];
    const self = {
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
    const src = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8'); // vitest는 apps/web에서 실행;
    new Function('self', src)(self);
    const push = async (data: unknown) => {
      let wait: Promise<unknown> = Promise.resolve();
      handlers.push!({
        data: { json: () => data },
        waitUntil: (p: Promise<unknown>) => (wait = p),
      });
      await wait;
    };
    return { push, shown };
  }

  it('NOTI-05 Web Push의 sound가 false면 silent: true, true면 silent: false', async () => {
    const sw = loadSw();
    await sw.push({ ...payload(false), v: 1 });
    await sw.push({ ...payload(true), v: 1 });
    expect(sw.shown.map((s) => s.opts.silent)).toEqual([true, false]);
  });
});
