import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ko from './locales/ko.json';
import { languageFromBrowser, resolveLanguage, selectMessage } from './index';

const vars = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join();
const PLURAL = /_(zero|one|two|few|many|other)$/;
const base = (k: string) => k.replace(PLURAL, '');
const koMap = ko as Record<string, string>;
const enMap = en as Record<string, string>;

describe('UX-07 번역 파일', () => {
  it('UX-07 ko와 en의 키 집합이 같다 (복수형 접미사를 뺀 기준 키)', () => {
    const koKeys = [...new Set(Object.keys(ko).map(base))].sort();
    const enKeys = [...new Set(Object.keys(en).map(base))].sort();
    expect(enKeys.filter((k) => !koKeys.includes(k))).toEqual([]);
    expect(koKeys.filter((k) => !enKeys.includes(k))).toEqual([]);
  });

  it('UX-07 복수형 키: ko는 _other만, en은 _other를 꼭 갖고, 복수형 키와 일반 키가 섞이지 않는다', () => {
    const koPlural = Object.keys(ko).filter((k) => PLURAL.test(k));
    expect(koPlural.filter((k) => !k.endsWith('_other'))).toEqual([]);
    for (const k of koPlural) {
      const b = base(k);
      expect(enMap[`${b}_other`], `${b}_other (en)`).toBeDefined();
      expect(enMap[b], `${b} (en, 접미사 없는 키가 같이 있으면 안 된다)`).toBeUndefined();
    }
    for (const k of Object.keys(en).filter((k) => PLURAL.test(k))) {
      expect(koMap[`${base(k)}_other`], `${base(k)}_other (ko)`).toBeDefined();
    }
  });

  it('UX-07 같은 키(복수형은 형태마다)는 같은 자리표시자({name} 등)를 쓴다', () => {
    const mismatched = Object.entries(en).filter(([k, v]) => {
      const ref = koMap[k] ?? koMap[`${base(k)}_other`];
      return ref === undefined || vars(ref) !== vars(v);
    });
    expect(mismatched).toEqual([]);
  });

  it('UX-07 빈 번역이 없다', () => {
    expect(Object.entries(en).filter(([, v]) => !v.trim())).toEqual([]);
  });

  it('UX-07 en 문구에 한글이 남아 있지 않다 (언어 이름 "한국어" 제외)', () => {
    const left = Object.entries(en).filter(
      ([k, v]) => k !== 'settings.language.ko' && /[가-힣]/.test(v),
    );
    expect(left).toEqual([]);
  });
});

describe('UX-07 복수형 (Intl.PluralRules)', () => {
  const enRules = new Intl.PluralRules('en-US');
  const koRules = new Intl.PluralRules('ko-KR');
  it('UX-07 영어는 1이면 _one, 그 밖은 _other', () => {
    expect(selectMessage(enMap, enRules, 'thread.replies', { count: 1 })).toBe('{count} reply');
    expect(selectMessage(enMap, enRules, 'thread.replies', { count: 2 })).toBe('{count} replies');
    expect(selectMessage(enMap, enRules, 'time.daysAgo', { n: 1 })).toBe('{n} day ago');
    expect(selectMessage(enMap, enRules, 'reaction.others', { count: 0 })).toBe(
      ' and {count} others',
    );
  });
  it('UX-07 한국어는 _other 하나', () => {
    expect(selectMessage(koMap, koRules, 'thread.replies', { count: 1 })).toBe('답글 {count}개');
  });
  it('UX-07 복수형이 아닌 키는 그대로', () => {
    expect(selectMessage(enMap, enRules, 'common.save')).toBe('Save');
  });
});

describe('UX-07 언어 고르기', () => {
  it('브라우저 언어를 따르면 en*은 영어, 그 밖은 한국어', () => {
    expect(languageFromBrowser(['en-US'])).toBe('en');
    expect(languageFromBrowser(['fr-FR', 'en-GB'])).toBe('en');
    expect(languageFromBrowser(['ko-KR', 'en-US'])).toBe('ko');
    expect(languageFromBrowser(['vi-VN'])).toBe('ko');
    expect(languageFromBrowser(undefined)).toBe('ko');
  });
  it('직접 고르면 브라우저 언어와 상관없다', () => {
    expect(resolveLanguage('ko', ['en-US'])).toBe('ko');
    expect(resolveLanguage('en', ['ko-KR'])).toBe('en');
    expect(resolveLanguage('auto', ['en-US'])).toBe('en');
  });
});
