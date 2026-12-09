import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { LOCAL_FEED_PLACEHOLDER, packagingPlan } from '../../scripts/packaging-env.mjs';
import { redactUrl, resolveConfig } from './config.js';
import { denyDevicePermission, denyDeviceSelection } from './devices.js';
import { updatesEnabled } from './lifecycle.js';
import { decideFrameNavigation, decideNavigation, decideWindowOpen } from './navigation.js';

// 보안 검토(2026-12-09) 지적 사항별 테스트

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEB = 'https://weave.sae-a.com';
const policy = {
  webOrigin: WEB,
  authOrigins: ['https://login.microsoftonline.com'],
  storageOrigins: ['https://files.sae-a.com'],
};
const BRAND = { brandSvgs: ['symbol-white.svg'] };
const okEnv = { WEAVE_WEB_ORIGIN: WEB, WEAVE_DESKTOP_UPDATE_FEED: 'https://dl.sae-a.com/weave/' };

describe('DESK-04 업데이트 피드', () => {
  it('배포 빌드는 피드가 없으면 실패, --dir(로컬)만 자리표시 주소를 electron-builder에 넘긴다', () => {
    expect(packagingPlan({ WEAVE_WEB_ORIGIN: WEB }, [], BRAND).errors.join()).toMatch(
      /WEAVE_DESKTOP_UPDATE_FEED/,
    );
    const local = packagingPlan({ WEAVE_WEB_ORIGIN: WEB }, ['--dir']);
    expect(local.errors).toEqual([]);
    expect(local.builderEnv.WEAVE_DESKTOP_UPDATE_FEED).toBe(LOCAL_FEED_PLACEHOLDER);
    expect(packagingPlan(okEnv, [], BRAND).errors).toEqual([]);
    expect(
      packagingPlan({ ...okEnv, WEAVE_DESKTOP_UPDATE_FEED: 'http://dl.sae-a.com/' }, [], BRAND)
        .errors,
    ).toHaveLength(1);
  });
  it('설치된 앱은 https 피드만 받는다 (개발 실행은 루프백 http 허용)', () => {
    const built = { WEAVE_WEB_ORIGIN: WEB };
    expect(() =>
      resolveConfig({
        built: { ...built, WEAVE_DESKTOP_UPDATE_FEED: 'http://localhost:8090/' },
        env: {},
        packaged: true,
      }),
    ).toThrow(/WEAVE_DESKTOP_UPDATE_FEED/);
    expect(
      resolveConfig({
        built: { ...built, WEAVE_DESKTOP_UPDATE_FEED: 'https://dl.sae-a.com/w/' },
        env: {},
        packaged: true,
      }).updateFeed,
    ).toBe('https://dl.sae-a.com/w/');
    expect(
      resolveConfig({
        built: {},
        env: { WEAVE_DESKTOP_UPDATE_FEED: 'http://localhost:8090/' },
        packaged: false,
      }).updateFeed,
    ).toBe('http://localhost:8090/');
  });
  it('Linux는 배포 대상이 아니다: 설치 파일 생성 거부, 업데이트 확인 꺼짐', () => {
    expect(packagingPlan(okEnv, ['--linux'], BRAND).errors.join()).toMatch(/Linux/);
    expect(packagingPlan(okEnv, ['--dir', '--linux']).errors).toEqual([]);
    const feedUrl = 'https://dl.sae-a.com/';
    expect(updatesEnabled({ packaged: true, platform: 'linux', feedUrl })).toBe(false);
    expect(updatesEnabled({ packaged: true, platform: 'win32', feedUrl })).toBe(true);
    expect(updatesEnabled({ packaged: true, platform: 'darwin', feedUrl })).toBe(true);
    expect(updatesEnabled({ packaged: false, platform: 'darwin', feedUrl })).toBe(false);
    expect(
      updatesEnabled({ packaged: true, platform: 'win32', feedUrl: 'http://dl.sae-a.com/' }),
    ).toBe(false);
    expect(readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')).not.toMatch(/^linux:/m);
  });
});

describe('DESK-01 설치된 앱의 origin', () => {
  it('WEAVE_WEB_ORIGIN이 박혀 있지 않으면 빌드도 시작도 실패한다', () => {
    expect(
      packagingPlan(
        { WEAVE_DESKTOP_UPDATE_FEED: okEnv.WEAVE_DESKTOP_UPDATE_FEED },
        [],
      ).errors.join(),
    ).toMatch(/WEAVE_WEB_ORIGIN/);
    expect(packagingPlan({}, ['--dir']).errors.join()).toMatch(/WEAVE_WEB_ORIGIN/);
    expect(() =>
      resolveConfig({ built: {}, env: { WEAVE_WEB_ORIGIN: WEB }, packaged: true }),
    ).toThrow(/WEAVE_WEB_ORIGIN/);
  });
  it('설치된 앱은 웹·로그인·저장소 origin에 루프백 http도 받지 않는다 (개발·E2E는 허용)', () => {
    for (const built of [
      { WEAVE_WEB_ORIGIN: 'http://localhost:5173' },
      { WEAVE_WEB_ORIGIN: WEB, WEAVE_DESKTOP_AUTH_ORIGINS: 'http://127.0.0.1:9080' },
      { WEAVE_WEB_ORIGIN: WEB, WEAVE_DESKTOP_STORAGE_ORIGINS: 'http://localhost:8333' },
    ])
      expect(() => resolveConfig({ built, env: {}, packaged: true })).toThrow();
    expect(
      packagingPlan({ ...okEnv, WEAVE_WEB_ORIGIN: 'http://localhost:5173' }, ['--dir']).errors,
    ).toHaveLength(1);
    const dev = resolveConfig({
      built: {},
      env: {
        WEAVE_DESKTOP_AUTH_ORIGINS: 'http://127.0.0.1:9080',
        WEAVE_DESKTOP_STORAGE_ORIGINS: 'http://localhost:8333',
      },
      packaged: false,
    });
    expect(dev).toMatchObject({
      authOrigins: ['http://127.0.0.1:9080'],
      storageOrigins: ['http://localhost:8333'],
    });
  });
});

describe('DESK-01 Electron 퓨즈', () => {
  it('electron-builder.yml에 퓨즈 5개', () => {
    const yml = readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
    const block = /^electronFuses:\n((?: {2}.+\n)+)/m.exec(yml)?.[1] ?? '';
    const fuses = Object.fromEntries(
      block
        .trim()
        .split('\n')
        .map((l) => l.trim().split(/:\s*/)),
    );
    expect(fuses).toEqual({
      runAsNode: 'false',
      enableNodeOptionsEnvironmentVariable: 'false',
      enableNodeCliInspectArguments: 'false',
      enableEmbeddedAsarIntegrityValidation: 'true',
      onlyLoadAppFromAsar: 'true',
    });
  });
});

describe('DESK-01 iframe 이동과 새 창', () => {
  it('iframe은 웹 앱·저장소 origin과 about:blank만', () => {
    expect(decideFrameNavigation(`${WEB}/x`, policy)).toBe('allow');
    expect(decideFrameNavigation('https://files.sae-a.com/f/1?sig=x', policy)).toBe('allow');
    expect(decideFrameNavigation('about:blank', policy)).toBe('allow');
    for (const u of [
      'https://evil.test/',
      'https://login.microsoftonline.com/',
      `blob:${WEB}/1`,
      'data:text/html,x',
      'file:///x',
    ])
      expect(decideFrameNavigation(u, policy)).toBe('block');
  });
  it('새 창은 최상위 프레임(referrer가 웹 앱이거나 없음)이 요청했을 때만 외부 브라우저로', () => {
    expect(decideWindowOpen('https://example.com/', policy, `${WEB}/w/1`)).toBe('external');
    expect(decideWindowOpen('https://example.com/', policy, '')).toBe('external');
    expect(decideWindowOpen('https://example.com/', policy, 'https://files.sae-a.com/')).toBe(
      'block',
    );
    expect(decideWindowOpen(`${WEB}/w/2`, policy, 'https://files.sae-a.com/')).toBe('block');
  });
});

describe('DESK-01 origin 비교는 http(s)만', () => {
  it('blob:·filesystem:은 origin이 같아 보여도 막는다', () => {
    for (const u of [`blob:${WEB}/0193`, `filesystem:${WEB}/temporary/x`]) {
      expect(decideNavigation(u, policy)).toBe('block');
      expect(decideWindowOpen(u, policy)).toBe('block');
    }
    expect(decideNavigation(`${WEB}/`, policy)).toBe('allow');
  });
});

describe('DESK-01 로드 실패 로그', () => {
  it('origin + 경로만 남긴다', () => {
    expect(redactUrl(`${WEB}/w/1/c/2?m=3&token=abc#x`)).toBe(`${WEB}/w/1/c/2`);
    expect(redactUrl('data:text/html,secret')).toBe('data:…');
    expect(redactUrl('nope')).toBe('(잘못된 URL)');
  });
});

describe('DESK-01 장치 접근은 언제나 거부', () => {
  it('Bluetooth·HID·Serial·USB 선택을 취소하고, 장치 권한은 false', () => {
    const session = new EventEmitter();
    const webContents = new EventEmitter();
    denyDeviceSelection({ session, webContents });
    const ev = () => ({ preventDefault: vi.fn() });
    const hid = vi.fn();
    const serial = vi.fn();
    const usb = vi.fn();
    const bt = vi.fn();
    const e1 = ev();
    session.emit('select-hid-device', e1, { deviceList: [{ deviceId: 'a' }] }, hid);
    session.emit('select-serial-port', ev(), [{ portId: 'p' }], {}, serial);
    session.emit('select-usb-device', ev(), { deviceList: [] }, usb);
    const e4 = ev();
    webContents.emit('select-bluetooth-device', e4, [{ deviceId: 'b' }], bt);
    expect(e1.preventDefault).toHaveBeenCalled();
    expect(e4.preventDefault).toHaveBeenCalled();
    expect(hid).toHaveBeenCalledWith();
    expect(usb).toHaveBeenCalledWith();
    expect(serial).toHaveBeenCalledWith('');
    expect(bt).toHaveBeenCalledWith('');
    expect(denyDevicePermission()).toBe(false);
  });
});
