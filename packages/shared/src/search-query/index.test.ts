import { describe, expect, it } from 'vitest';
import {
  emptySearchQuery,
  formatSearchQuery,
  isEmptySearchQuery,
  isValidDate,
  parseSearchQuery,
  type ParsedSearchQuery,
} from './index.js';

const strip = ({ issues: _issues, ...rest }: ParsedSearchQuery) => rest;

describe('SRCH-02 검색 수식어 파서', () => {
  it('SRCH-01 한글 단어와 일반 단어는 terms로 (AND)', () => {
    const q = parseSearchQuery('  배포  일정 확인  ');
    expect(q.terms).toEqual(['배포', '일정', '확인']);
    expect(q.issues).toEqual([]);
  });

  it('SRCH-02 "정확한 문구"는 phrases로, 따옴표 안의 공백·수식어처럼 보이는 글자도 그대로', () => {
    const q = parseSearchQuery('"배포 일정 from:@kim" 확인');
    expect(q.phrases).toEqual(['배포 일정 from:@kim']);
    expect(q.terms).toEqual(['확인']);
    expect(q.from).toEqual([]);
  });

  it('SRCH-02 스마트 따옴표도 따옴표로 본다', () => {
    expect(parseSearchQuery('“오더 현황”').phrases).toEqual(['오더 현황']);
  });

  it('SRCH-02 닫히지 않은 따옴표는 끝까지를 문구로 보고 안내한다', () => {
    const q = parseSearchQuery('확인 "배포 일정');
    expect(q.phrases).toEqual(['배포 일정']);
    expect(q.issues).toEqual([{ token: '배포 일정', code: 'unclosed_quote' }]);
  });

  it('SRCH-02 from:@이름 / in:#채널 / in:채널 / in:@이름(DM), 한글 이름과 따옴표로 묶은 공백 이름', () => {
    const q = parseSearchQuery('from:@김지은 from:"남궁 리아" in:#생산-베트남 in:배포 in:@bob');
    expect(q.from).toEqual(['김지은', '남궁 리아']);
    expect(q.inChannels).toEqual(['생산-베트남', '배포']);
    expect(q.inUsers).toEqual(['bob']);
  });

  it('SRCH-02 수식어 이름과 has·is 값은 대소문자를 가리지 않고, 이름 값은 입력 그대로 둔다', () => {
    const q = parseSearchQuery('FROM:@Alice In:#Dev HAS:File Is:THREAD');
    expect(q.from).toEqual(['Alice']);
    expect(q.inChannels).toEqual(['Dev']);
    expect(q.has).toEqual(['file']);
    expect(q.isThread).toBe(true);
  });

  it('SRCH-02 before·after·on은 실제 날짜만 받고, 잘못된 날짜는 조건에서 빼고 안내한다', () => {
    const q = parseSearchQuery('before:2026-12-31 after:2026-02-30 on:2026-13-01 on:26-1-1');
    expect(q.before).toBe('2026-12-31');
    expect(q.after).toBeNull();
    expect(q.on).toBeNull();
    expect(q.issues.map((i) => i.code)).toEqual(['invalid_date', 'invalid_date', 'invalid_date']);
    expect(isValidDate('2024-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
  });

  it('SRCH-02 같은 날짜 수식어가 여러 번이면 마지막 것을 쓴다', () => {
    expect(parseSearchQuery('on:2026-01-01 on:2026-01-02').on).toBe('2026-01-02');
  });

  it('SRCH-02 has:file|link, is:thread 외의 값은 무시하고 안내한다', () => {
    const q = parseSearchQuery('has:file has:link has:image is:pinned has:FILE');
    expect(q.has).toEqual(['file', 'link']);
    expect(q.isThread).toBe(false);
    expect(q.issues).toEqual([
      { token: 'has:image', code: 'unknown_value' },
      { token: 'is:pinned', code: 'unknown_value' },
    ]);
  });

  it('SRCH-02 값이 빈 수식어(from:, in:#)는 무시하고 안내한다', () => {
    const q = parseSearchQuery('from: in:# from:@ 확인');
    expect(q.terms).toEqual(['확인']);
    expect(q.issues.map((i) => i.code)).toEqual(['empty_value', 'empty_value', 'empty_value']);
  });

  it('SRCH-02 모르는 키:값(URL, 시각)은 수식어가 아니라 일반 단어다', () => {
    const q = parseSearchQuery('https://weave.example/a 10:30 to:@kim');
    expect(q.terms).toEqual(['https://weave.example/a', '10:30', 'to:@kim']);
    expect(q.issues).toEqual([]);
  });

  it('SRCH-02 같은 단어·사람은 한 번만', () => {
    const q = parseSearchQuery('배포 배포 from:@a from:@a');
    expect(q.terms).toEqual(['배포']);
    expect(q.from).toEqual(['a']);
  });

  it('SRCH-02 사람·채널 이름은 해석하지 않는다(토큰만) — ID로 바꾸는 것은 서버', () => {
    const q = parseSearchQuery('from:@00000000-0000-0000-0000-000000000000');
    expect(q.from).toEqual(['00000000-0000-0000-0000-000000000000']);
  });

  it('SRCH-02 필터 UI와 양방향: format 후 다시 파싱하면 같은 조건 (순서 고정)', () => {
    const inputs = [
      '배포 "오더 현황" from:@김지은 from:"남궁 리아" in:#dev in:@bob before:2026-12-31 after:2026-01-01 on:2026-06-01 has:file has:link is:thread',
      'IS:thread 확인 has:LINK',
      '"닫히지 않은',
    ];
    for (const input of inputs) {
      const q = parseSearchQuery(input);
      expect(strip(parseSearchQuery(formatSearchQuery(q)))).toEqual(strip(q));
    }
    expect(formatSearchQuery(parseSearchQuery('is:thread 확인 from:"남궁 리아"'))).toBe(
      '확인 from:@"남궁 리아" is:thread',
    );
  });

  it('SRCH-02 필터 UI에서 조건만 만든 경우도 검색어로 만든다', () => {
    expect(
      formatSearchQuery({ ...emptySearchQuery(), inChannels: ['생산-베트남'], has: ['file'] }),
    ).toBe('in:#생산-베트남 has:file');
  });

  it('SRCH-01 찾을 조건이 하나도 없으면 빈 검색', () => {
    expect(isEmptySearchQuery(parseSearchQuery('   '))).toBe(true);
    expect(isEmptySearchQuery(parseSearchQuery('has:nothing'))).toBe(true);
    expect(isEmptySearchQuery(parseSearchQuery('has:file'))).toBe(false);
  });
});
