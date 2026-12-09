import type { MeDto } from '@weave/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLanguagePreference } from '../i18n';
import { resetDesktopForTest } from '../platform/desktopBridge';
import { useSession } from '../stores/session';
import { applyServerLocale, startLanguageSync } from './languageSync';

const me = (locale: MeDto['locale']): MeDto => ({
  id: '0190f0b6-0000-7000-8000-000000000001',
  email: 'a@sae-a.test',
  name: '나',
  displayName: null,
  title: null,
  timezone: 'Asia/Seoul',
  avatarUrl: null,
  statusEmoji: null,
  statusText: null,
  locale,
});

const setBrowser = (langs: string[]) =>
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(langs);

beforeEach(() => {
  localStorage.clear();
  resetDesktopForTest();
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (window as { weaveDesktop?: unknown }).weaveDesktop;
});

describe('UX-07 서버 화면 언어(MeDto.locale) 따르기', () => {
  it('UX-07 서버 값이 있으면 그 언어가 이기고, 지금 화면과 다르면 다시 불러온다 (캐시도 고친다)', () => {
    setBrowser(['ko-KR']);
    const reload = vi.fn();
    expect(applyServerLocale('en', 'ko', reload)).toBe('reload');
    expect(reload).toHaveBeenCalledOnce();
    expect(getLanguagePreference()).toBe('en');
  });

  it('UX-07 null이면 브라우저 언어를 따른다', () => {
    const reload = vi.fn();
    setBrowser(['en-US']);
    expect(applyServerLocale(null, 'ko', reload)).toBe('reload');
    expect(getLanguagePreference()).toBe('auto');
    setBrowser(['ko-KR']);
    expect(applyServerLocale(null, 'ko', reload)).toBe('same');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('UX-07 지금 화면 언어와 같으면 다시 불러오지 않고 캐시만 맞춘다', () => {
    setBrowser(['en-US']);
    const reload = vi.fn();
    expect(applyServerLocale('ko', 'ko', reload)).toBe('same');
    expect(reload).not.toHaveBeenCalled();
    expect(getLanguagePreference()).toBe('ko');
  });

  it('UX-07 캐시에 쓸 수 없으면 다시 불러오지 않는다 (무한 새로고침 방지)', () => {
    setBrowser(['ko-KR']);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const reload = vi.fn();
    expect(applyServerLocale('en', 'ko', reload)).toBe('unsaved');
    expect(reload).not.toHaveBeenCalled();
  });

  it('UX-07 세션(로그인·refresh·me.updated)의 locale을 따르고, 같은 값을 여러 번 받아도 한 번만 처리한다. 셸에 언어를 알린다', () => {
    setBrowser(['ko-KR']);
    const setLanguage = vi.fn().mockResolvedValue(undefined);
    (window as { weaveDesktop?: unknown }).weaveDesktop = { setLanguage };
    const reload = vi.fn();
    useSession.setState({ status: 'anon', me: null });
    startLanguageSync(reload);
    // 시작할 때 지금 화면 언어(테스트 환경은 ko)를 셸에 보낸다
    expect(setLanguage).toHaveBeenCalledWith({ language: 'ko' });

    useSession.setState({ status: 'authed', me: me('ko') });
    expect(reload).not.toHaveBeenCalled();
    // me.updated가 워크스페이스마다 같은 값으로 온다
    useSession.setState({ me: me('en') });
    useSession.setState({ me: me('en') });
    useSession.setState({ me: { ...me('en'), statusText: '회의 중' } });
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('UX-07 데스크톱 셸에 setLanguage가 없으면', () => {
  it('UX-07 아무것도 하지 않는다', async () => {
    (window as { weaveDesktop?: unknown }).weaveDesktop = {};
    const { setDesktopLanguage } = await import('../platform/desktopBridge');
    expect(() => setDesktopLanguage('en')).not.toThrow();
  });
});
