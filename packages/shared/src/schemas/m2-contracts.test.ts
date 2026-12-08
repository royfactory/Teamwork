import { describe, expect, it } from 'vitest';
import { LIMITS } from '../constants/limits.js';
import { ClientFrame } from '../events/protocol.js';
import { EVENT_PAYLOADS } from '../events/catalog.js';
import { MarkActivityReadBody } from './activity.js';
import {
  addedMentions,
  Doc,
  docChannelLinks,
  docMentions,
  docToPlainText,
  EMOJI_SHORTCODE,
} from './doc.js';
import { PutDraftBody } from './drafts.js';
import { CreateEmailInvitesBody, CreateInviteLinkBody, InviteToken } from './invites.js';
import { MessageDto, ReactionSummaryDto, SendMessageBody } from './messages.js';
import { SetStatusBody } from './presence.js';
import { BootstrapResponse } from './workspaces.js';

const U1 = '0193a1b2-0000-7000-8000-000000000001';
const U2 = '0193a1b2-0000-7000-8000-000000000002';
const C1 = '0193a1b2-0000-7000-8000-0000000000c1';
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const doc = (...content: unknown[]) => ({ type: 'doc', content: [p(...content)] });
const mention = (attrs: unknown) => ({ type: 'mention', attrs });

describe('MSG-03 멘션 노드', () => {
  it('MSG-03 사용자·@channel·@here 멘션을 통과시키고, 멘션 목록을 뽑는다', () => {
    const d = Doc.parse(
      doc(
        { type: 'text', text: '확인 ' },
        mention({ kind: 'user', userId: U1, label: '김지은' }),
        mention({ kind: 'user', userId: U1 }),
        mention({ kind: 'here' }),
      ),
    );
    expect(docMentions(d)).toEqual({ userIds: [U1], channel: false, here: true });
    expect(docToPlainText(d)).toBe('확인 @김지은@@here');
  });

  it('MSG-03 kind가 user인데 userId가 없거나 uuid가 아니면 거절한다', () => {
    expect(Doc.safeParse(doc(mention({ kind: 'user' }))).success).toBe(false);
    expect(Doc.safeParse(doc(mention({ kind: 'user', userId: 'alice' }))).success).toBe(false);
    expect(Doc.safeParse(doc(mention({ kind: 'everyone' }))).success).toBe(false);
    expect(Doc.safeParse(doc({ type: 'mention' })).success).toBe(false);
  });

  it('MSG-02 XSS: 멘션·채널 링크의 모르는 속성(href, onclick, class)은 저장하지 않는다', () => {
    const d = Doc.parse(
      doc(
        mention({
          kind: 'user',
          userId: U1,
          label: '<img src=x onerror=alert(1)>',
          href: 'javascript:alert(1)',
          onclick: 'x',
        }),
        { type: 'channelLink', attrs: { channelId: C1, label: 'general', class: 'evil' } },
      ),
    );
    const json = JSON.stringify(d);
    expect(json).not.toContain('javascript:');
    expect(json).not.toContain('onclick');
    expect(json).not.toContain('evil');
    // label은 글자로만 쓰인다(렌더러가 이스케이프). 길이 상한은 있다
    expect(
      Doc.safeParse(
        doc(
          mention({
            kind: 'user',
            userId: U1,
            label: 'a'.repeat(LIMITS.mentionLabelMaxLength + 1),
          }),
        ),
      ).success,
    ).toBe(false);
  });

  it('MSG-05 편집에서 새로 추가된 멘션만 뽑는다', () => {
    const before = Doc.parse(doc(mention({ kind: 'user', userId: U1 })));
    const after = Doc.parse(
      doc(
        mention({ kind: 'user', userId: U1 }),
        mention({ kind: 'user', userId: U2 }),
        mention({ kind: 'channel' }),
      ),
    );
    expect(addedMentions(before, after)).toEqual({ userIds: [U2], channel: true, here: false });
    expect(addedMentions(null, before).userIds).toEqual([U1]);
  });

  it('MSG-02 멘션 노드를 넣어도 깊이·노드 수 상한은 그대로다', () => {
    let n: unknown = mention({ kind: 'here' });
    for (let i = 0; i < LIMITS.messageDocMaxDepth; i++) n = { type: 'blockquote', content: [n] };
    expect(Doc.safeParse({ type: 'doc', content: [n] }).success).toBe(false);
    const many = Array.from({ length: LIMITS.messageDocMaxNodes }, () => mention({ kind: 'here' }));
    expect(
      Doc.safeParse({
        type: 'doc',
        content: [p(...many.slice(0, 1999)), p(...many.slice(0, 1999)), p(...many.slice(0, 1999))],
      }).success,
    ).toBe(false);
  });
});

describe('MSG-04 채널 링크 · 이모지 노드', () => {
  it('MSG-04 채널 링크는 channelId(uuid)가 있어야 하고, 링크 목록을 뽑는다', () => {
    const d = Doc.parse(doc({ type: 'channelLink', attrs: { channelId: C1, label: 'general' } }));
    expect(docChannelLinks(d)).toEqual([C1]);
    expect(docToPlainText(d)).toBe('#general');
    expect(
      Doc.safeParse(doc({ type: 'channelLink', attrs: { channelId: 'general' } })).success,
    ).toBe(false);
  });

  it('MSG-04 MSG-07 이모지 단축 이름 규칙 (피부톤 포함)', () => {
    for (const ok of [
      'smile',
      'thumbsup',
      '+1',
      'thumbsup::skin-tone-2',
      'face_with_thermometer',
      'a'.repeat(64),
    ])
      expect(EMOJI_SHORTCODE.test(ok)).toBe(true);
    for (const bad of [
      '',
      'Smile',
      ':smile:',
      'smile::skin-tone-7',
      'a'.repeat(65),
      '<b>',
      'smi le',
    ])
      expect(EMOJI_SHORTCODE.test(bad)).toBe(false);
    const d = Doc.parse(doc({ type: 'emoji', attrs: { name: 'tada' } }));
    expect(docToPlainText(d)).toBe(':tada:');
    expect(Doc.safeParse(doc({ type: 'emoji', attrs: { name: '<script>' } })).success).toBe(false);
  });
});

describe('THR-01 MSG-07 메시지 계약 확장 (하위 호환)', () => {
  const base = {
    id: U1,
    channelId: C1,
    seq: 1,
    userId: U2,
    kind: 'user',
    systemType: null,
    systemData: null,
    clientMsgId: null,
    contentJson: null,
    contentText: '',
    threadRootId: null,
    replyCount: 0,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-08T00:00:00.000Z',
  };

  it('THR-01 M1 형태의 MessageDto(새 필드 없음)도 그대로 통과한다', () => {
    expect(MessageDto.safeParse(base).success).toBe(true);
  });

  it('THR-02 참여자는 최대 5명, MSG-07 리액션 요약의 사람 목록은 최대 10명', () => {
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => `0193a1b2-0000-7000-8000-${String(i).padStart(12, '0')}`);
    expect(MessageDto.safeParse({ ...base, replyParticipantIds: ids(5) }).success).toBe(true);
    expect(MessageDto.safeParse({ ...base, replyParticipantIds: ids(6) }).success).toBe(false);
    expect(
      ReactionSummaryDto.safeParse({ emoji: 'tada', count: 11, userIds: ids(10) }).success,
    ).toBe(true);
    expect(
      ReactionSummaryDto.safeParse({ emoji: 'tada', count: 11, userIds: ids(11) }).success,
    ).toBe(false);
  });

  it('THR-03 채널에도 보내기는 스레드 답글에만 쓸 수 있다', () => {
    const body = { clientMsgId: U1, contentJson: doc({ type: 'text', text: 'x' }) };
    expect(SendMessageBody.safeParse(body).success).toBe(true);
    expect(
      SendMessageBody.safeParse({ ...body, threadRootId: U2, alsoSendToChannel: true }).success,
    ).toBe(true);
    expect(SendMessageBody.safeParse({ ...body, alsoSendToChannel: true }).success).toBe(false);
  });
});

describe('MSG-10 NOTI-02 PRES-03 WS-03 요청 경계값', () => {
  it('MSG-10 임시 저장도 메시지 문서 계약을 따른다', () => {
    expect(
      PutDraftBody.safeParse({ contentJson: doc({ type: 'text', text: '작성 중' }) }).success,
    ).toBe(true);
    expect(
      PutDraftBody.safeParse({ contentJson: { type: 'doc', content: [{ type: 'html' }] } }).success,
    ).toBe(false);
  });

  it('NOTI-02 Activity 읽음은 1~100개 또는 전부', () => {
    expect(MarkActivityReadBody.safeParse({ ids: [U1] }).success).toBe(true);
    expect(MarkActivityReadBody.safeParse({ all: true }).success).toBe(true);
    expect(MarkActivityReadBody.safeParse({ ids: [] }).success).toBe(false);
    expect(
      MarkActivityReadBody.safeParse({ ids: Array(LIMITS.activityReadBatchMax + 1).fill(U1) })
        .success,
    ).toBe(false);
    expect(MarkActivityReadBody.safeParse({}).success).toBe(false);
  });

  it('PRES-03 상태 문구는 100자까지, 이모지나 문구 중 하나는 있어야 한다', () => {
    const ok = { emoji: 'palm_tree', text: '가'.repeat(100), expiresAt: null };
    expect(SetStatusBody.safeParse(ok).success).toBe(true);
    expect(SetStatusBody.safeParse({ ...ok, text: '가'.repeat(101) }).success).toBe(false);
    expect(SetStatusBody.safeParse({ emoji: null, text: '   ', expiresAt: null }).success).toBe(
      false,
    );
    expect(SetStatusBody.safeParse({ ...ok, emoji: '🌴' }).success).toBe(false); // 단축 이름만
  });

  it('WS-03 이메일 초대는 한 번에 50개까지, 형식이 틀리면 거절, 대소문자·공백은 정리', () => {
    const r = CreateEmailInvitesBody.parse({ emails: ['  New@Sae-A.test '] });
    expect(r.emails).toEqual(['new@sae-a.test']);
    expect(CreateEmailInvitesBody.safeParse({ emails: [] }).success).toBe(false);
    expect(CreateEmailInvitesBody.safeParse({ emails: ['not-an-email'] }).success).toBe(false);
    expect(CreateEmailInvitesBody.safeParse({ emails: Array(51).fill('a@b.co') }).success).toBe(
      false,
    );
  });

  it('WS-03 초대 링크 만료는 1일/7일/30일/무제한, 사용 횟수는 1 이상 또는 무제한', () => {
    for (const expiresIn of ['1d', '7d', '30d', 'never'])
      expect(CreateInviteLinkBody.safeParse({ expiresIn, maxUses: null }).success).toBe(true);
    expect(CreateInviteLinkBody.safeParse({ expiresIn: '2d', maxUses: null }).success).toBe(false);
    expect(CreateInviteLinkBody.safeParse({ expiresIn: '1d', maxUses: 0 }).success).toBe(false);
    expect(InviteToken.safeParse('short').success).toBe(false);
    expect(InviteToken.safeParse('a'.repeat(43)).success).toBe(true);
  });
});

describe('PRES-01 PRES-02 RT-01 실시간 프레임 · 이벤트 카탈로그', () => {
  it('RT-01 ClientFrame은 subscribe·pong에 더해 typing·presence.watch·focus를 받는다', () => {
    const typing = { t: 'typing', wid: U1, channelId: C1, threadRootId: null };
    expect(ClientFrame.safeParse(typing).success).toBe(true);
    expect(ClientFrame.safeParse({ t: 'unknown' }).success).toBe(false);
    expect(ClientFrame.safeParse({ t: 'subscribe', cursors: { [U1]: 3 } }).success).toBe(true);
    expect(ClientFrame.safeParse({ t: 'focus', state: 'hidden' }).success).toBe(true);
    expect(ClientFrame.safeParse({ t: 'focus', state: 'asleep' }).success).toBe(false);
  });

  it('PRES-01 presence.watch는 한 번에 500명까지', () => {
    const ids = (n: number) => Array(n).fill(U1);
    expect(
      ClientFrame.safeParse({ t: 'presence.watch', userIds: ids(LIMITS.presenceWatchMax) }).success,
    ).toBe(true);
    expect(
      ClientFrame.safeParse({ t: 'presence.watch', userIds: ids(LIMITS.presenceWatchMax + 1) })
        .success,
    ).toBe(false);
  });

  it('MSG-07 THR-02 M2 이벤트가 카탈로그에 있고, M1 이벤트는 그대로 남아 있다', () => {
    for (const t of [
      'message.created',
      'read_state.updated',
      'channel.prefs_updated',
      'user.updated',
      'reaction.added',
      'reaction.removed',
      'thread.updated',
      'thread_follow.updated',
      'thread_read.updated',
      'activity.created',
      'activity.read',
      'draft.updated',
      'member.joined',
    ])
      expect(Object.keys(EVENT_PAYLOADS)).toContain(t);
    expect(
      EVENT_PAYLOADS['reaction.added'].safeParse({
        messageId: U1,
        channelId: C1,
        threadRootId: null,
        emoji: 'tada',
        userId: U2,
        count: 1,
      }).success,
    ).toBe(true);
  });

  it('MSG-10 THR-05 NOTI-02 bootstrap 확장 필드는 없어도(M1 서버 응답) 통과한다', () => {
    const boot = {
      workspace: { id: U1, name: 'x', slug: 'xxx', iconUrl: null, role: 'owner' },
      me: { userId: U2, role: 'owner' },
      channels: [],
      users: [],
      eventSeq: 0,
    };
    expect(BootstrapResponse.safeParse(boot).success).toBe(true);
    expect(
      BootstrapResponse.safeParse({
        ...boot,
        threads: { unreadCount: 2 },
        activity: { unreadCount: 1 },
        drafts: [],
      }).success,
    ).toBe(true);
  });
});
