import { describe, expect, it } from 'vitest';
import { EVENT_PAYLOADS } from '../events/catalog.js';
import { MeDto, UpdateMeBody, UserDto } from './users.js';

const user = {
  id: '0193a1b2-0000-7000-8000-000000000001',
  email: 'a@sae-a.test',
  name: '김지은',
  displayName: null,
  title: null,
  timezone: 'Asia/Seoul',
  avatarUrl: null,
  statusEmoji: null,
  statusText: null,
};

describe('UX-07 화면 언어 계약', () => {
  it('UX-07 PATCH /me locale은 ko·en·null(브라우저 따르기)만 받는다', () => {
    for (const locale of ['ko', 'en', null])
      expect(UpdateMeBody.safeParse({ locale }).success).toBe(true);
    for (const locale of ['ja', 'en-US', '', 1])
      expect(UpdateMeBody.safeParse({ locale }).success).toBe(false);
    expect(UpdateMeBody.parse({ name: 'x' })).not.toHaveProperty('locale');
  });
  it('UX-07 MeDto에는 locale이 있고, 다른 사람에게 가는 UserDto는 locale을 버린다', () => {
    expect(MeDto.safeParse({ ...user, locale: null }).success).toBe(true);
    expect(MeDto.safeParse({ ...user, locale: 'ja' }).success).toBe(false);
    expect(UserDto.parse({ ...user, locale: 'en' })).not.toHaveProperty('locale');
  });
  it('UX-07 me.updated는 locale만 싣는다', () => {
    expect(EVENT_PAYLOADS['me.updated'].safeParse({ locale: 'en' }).success).toBe(true);
    expect(EVENT_PAYLOADS['me.updated'].safeParse({ locale: null }).success).toBe(true);
    expect(EVENT_PAYLOADS['me.updated'].safeParse({}).success).toBe(false);
  });
});
