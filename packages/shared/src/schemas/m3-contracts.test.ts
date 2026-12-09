import { describe, expect, it } from 'vitest';
import { LIMITS, THUMB_SIZES } from '../constants/limits.js';
import { ClientFrame, EPHEMERAL_PAYLOADS } from '../events/protocol.js';
import { EVENT_TYPES } from '../events/catalog.js';
import {
  FileDto,
  FileThumbSize,
  FileUrlsBody,
  PrepareAvatarBody,
  PrepareUploadBody,
} from './files.js';
import { MessageDto, SendMessageBody } from './messages.js';
import {
  DndSchedule,
  NotificationPayload,
  PushSubscriptionBody,
  SetDndScheduleBody,
  UpdateNotificationPrefsBody,
  UpdateUserPreferencesBody,
} from './notifications.js';
import { SearchMessagesQuery } from './search.js';
import { UserDto } from './users.js';
import { BootstrapResponse } from './workspaces.js';

const U = (n: number) => `0193a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const file = {
  id: U(1),
  uploaderId: U(2),
  channelId: null,
  messageId: null,
  name: '견적서.pdf',
  size: 1024,
  mime: 'application/pdf',
  status: 'processing',
  previewKind: 'pdf',
  width: null,
  height: null,
  thumbSizes: [],
  attachmentOnly: false,
  createdAt: '2026-12-08T00:00:00.000Z',
};

describe('FILE-01 ~ 06 파일 계약', () => {
  it('FILE-01 업로드 준비는 이름 1~255자, 크기 양수', () => {
    expect(
      PrepareUploadBody.safeParse({ name: '사진.png', size: 1, mime: 'image/png' }).success,
    ).toBe(true);
    expect(PrepareUploadBody.safeParse({ name: '', size: 1, mime: 'image/png' }).success).toBe(
      false,
    );
    expect(PrepareUploadBody.safeParse({ name: 'a'.repeat(256), size: 1, mime: 'x' }).success).toBe(
      false,
    );
    expect(PrepareUploadBody.safeParse({ name: 'a', size: 0, mime: 'x' }).success).toBe(false);
  });

  it('FILE-01 메시지 첨부는 10개까지, 같은 파일 두 번은 안 된다. 첨부 없는 M2 전송 본문도 그대로 통과', () => {
    const body = {
      clientMsgId: U(9),
      contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
    };
    expect(SendMessageBody.safeParse(body).success).toBe(true);
    expect(SendMessageBody.safeParse({ ...body, fileIds: [U(1), U(2)] }).success).toBe(true);
    expect(SendMessageBody.safeParse({ ...body, fileIds: [U(1), U(1)] }).success).toBe(false);
    const eleven = Array.from({ length: LIMITS.filesPerMessage + 1 }, (_, i) => U(i + 1));
    expect(SendMessageBody.safeParse({ ...body, fileIds: eleven }).success).toBe(false);
  });

  it('FILE-02 썸네일 크기 스키마는 상수(360/720/1440)와 같다', () => {
    for (const s of THUMB_SIZES) expect(FileThumbSize.safeParse(s).success).toBe(true);
    expect(FileThumbSize.safeParse(480).success).toBe(false);
    expect(FileDto.safeParse({ ...file, thumbSizes: [360, 720] }).success).toBe(true);
  });

  it('FILE-01 MessageDto에 files를 담을 수 있고(최대 10개), 없어도 통과한다 (하위 호환)', () => {
    const m = {
      id: U(5),
      channelId: U(6),
      seq: 1,
      userId: U(2),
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
    expect(MessageDto.safeParse(m).success).toBe(true);
    expect(MessageDto.safeParse({ ...m, files: [file] }).success).toBe(true);
  });

  it('FILE-03 서명 URL은 한 번에 100개까지', () => {
    const item = { fileId: U(1), variant: 'thumb_360' };
    expect(FileUrlsBody.safeParse({ items: [item] }).success).toBe(true);
    expect(FileUrlsBody.safeParse({ items: Array(101).fill(item) }).success).toBe(false);
    expect(FileUrlsBody.safeParse({ items: [{ ...item, variant: 'thumb_480' }] }).success).toBe(
      false,
    );
  });

  it('AUTH-06 아바타는 JPG/PNG/GIF/WebP, 5MB 이하', () => {
    const mb = 1024 * 1024;
    expect(PrepareAvatarBody.safeParse({ size: 5 * mb, mime: 'image/webp' }).success).toBe(true);
    expect(PrepareAvatarBody.safeParse({ size: 5 * mb + 1, mime: 'image/png' }).success).toBe(
      false,
    );
    expect(PrepareAvatarBody.safeParse({ size: 10, mime: 'image/svg+xml' }).success).toBe(false);
    // 아바타 필드가 없는 M2 UserDto도 통과
    const u = {
      id: U(1),
      email: 'a@sae-a.test',
      name: 'a',
      displayName: null,
      title: null,
      timezone: 'Asia/Seoul',
      avatarUrl: null,
      statusEmoji: null,
      statusText: null,
    };
    expect(UserDto.safeParse(u).success).toBe(true);
    expect(UserDto.safeParse({ ...u, avatarUrls: null, dndUntil: null }).success).toBe(true);
  });
});

describe('SRCH-01 검색 계약', () => {
  it('SRCH-01 검색어 1~200자, 정렬 기본 관련도, 페이지 20개', () => {
    expect(SearchMessagesQuery.parse({ q: '배포' })).toMatchObject({
      sort: 'relevance',
      limit: 20,
    });
    expect(SearchMessagesQuery.safeParse({ q: '  ' }).success).toBe(false);
    expect(SearchMessagesQuery.safeParse({ q: 'a'.repeat(201) }).success).toBe(false);
    expect(SearchMessagesQuery.safeParse({ q: 'a', sort: 'oldest' }).success).toBe(false);
  });
});

describe('NOTI-03 ~ 06 알림 계약', () => {
  it('NOTI-03 키워드는 20개까지, 각 50자, 대소문자만 다른 중복은 합친다. 빈 PATCH는 400', () => {
    expect(
      UpdateNotificationPrefsBody.parse({ keywords: ['배포', 'Deploy', 'deploy'] }).keywords,
    ).toEqual(['배포', 'deploy']);
    expect(
      UpdateNotificationPrefsBody.safeParse({
        keywords: Array.from({ length: 21 }, (_, i) => `k${i}`),
      }).success,
    ).toBe(false);
    expect(UpdateNotificationPrefsBody.safeParse({ keywords: ['a'.repeat(51)] }).success).toBe(
      false,
    );
    expect(UpdateNotificationPrefsBody.safeParse({}).success).toBe(false);
    expect(UpdateNotificationPrefsBody.safeParse({ notifyDefault: 'loud' }).success).toBe(false);
    expect(UpdateUserPreferencesBody.safeParse({ notifySound: false }).success).toBe(true);
    expect(UpdateUserPreferencesBody.safeParse({}).success).toBe(false);
  });

  it('NOTI-05 방해금지 스케줄은 요일별 [HH:MM, HH:MM], 자정을 넘어도 되고 시작=끝은 안 된다', () => {
    expect(
      DndSchedule.safeParse({ mon: ['22:00', '08:00'], sat: ['00:00', '23:59'] }).success,
    ).toBe(true);
    expect(DndSchedule.safeParse({ mon: ['24:00', '08:00'] }).success).toBe(false);
    expect(DndSchedule.safeParse({ mon: ['9:00', '18:00'] }).success).toBe(false);
    expect(DndSchedule.safeParse({ mon: ['09:00', '09:00'] }).success).toBe(false);
    expect(DndSchedule.safeParse({ funday: ['09:00', '10:00'] }).success).toBe(false);
    expect(SetDndScheduleBody.safeParse({ schedule: null }).success).toBe(true);
  });

  it('NOTI-04 알림 미리보기는 100자까지, 숨기면 null', () => {
    const n = {
      wid: U(1),
      channelId: U(2),
      messageId: U(3),
      threadRootId: null,
      kind: 'mention',
      senderId: U(4),
      title: '김지은 · #배포',
      body: 'x'.repeat(100),
      sound: true,
      tag: 'm:3',
      createdAt: '2026-12-08T00:00:00.000Z',
    };
    expect(NotificationPayload.safeParse(n).success).toBe(true);
    expect(NotificationPayload.safeParse({ ...n, body: null }).success).toBe(true);
    expect(NotificationPayload.safeParse({ ...n, body: 'x'.repeat(101) }).success).toBe(false);
    expect(EPHEMERAL_PAYLOADS.notification.safeParse(n).success).toBe(true);
  });

  it('NOTI-04 Web Push 구독은 https 엔드포인트와 base64url 키만', () => {
    const sub = {
      endpoint: 'https://push.example/abc',
      expirationTime: null,
      keys: { p256dh: 'BOr_x-1', auth: 'k9_-' },
    };
    expect(PushSubscriptionBody.safeParse(sub).success).toBe(true);
    expect(
      PushSubscriptionBody.safeParse({ ...sub, endpoint: 'http://push.example/abc' }).success,
    ).toBe(false);
    expect(
      PushSubscriptionBody.safeParse({ ...sub, keys: { p256dh: '<script>', auth: 'x' } }).success,
    ).toBe(false);
  });

  it('NOTI-04 focus 프레임에 clientType·notifyPermission을 더해도 되고, 없어도 된다 (하위 호환)', () => {
    expect(ClientFrame.safeParse({ t: 'focus', state: 'active' }).success).toBe(true);
    expect(
      ClientFrame.safeParse({
        t: 'focus',
        state: 'active',
        clientType: 'desktop',
        notifyPermission: 'granted',
      }).success,
    ).toBe(true);
    expect(
      ClientFrame.safeParse({ t: 'focus', state: 'active', clientType: 'mobile' }).success,
    ).toBe(false);
  });

  it('NOTI-04 M3는 기록 이벤트를 새로 만들지 않는다 (파일은 message.updated, DND·아바타는 user.updated, 알림은 ephemeral)', () => {
    expect(EVENT_TYPES).not.toContain('notification');
    expect(EVENT_TYPES).not.toContain('file.updated');
  });

  it('NOTI-03 FILE-01 bootstrap 확장(notifications, limits)은 없어도 통과한다', () => {
    const boot = {
      workspace: { id: U(1), name: 'x', slug: 'xxx', iconUrl: null, role: 'owner' },
      me: { userId: U(2), role: 'owner' },
      channels: [],
      users: [],
      eventSeq: 0,
    };
    expect(BootstrapResponse.safeParse(boot).success).toBe(true);
    expect(
      BootstrapResponse.safeParse({
        ...boot,
        notifications: {
          notifyDefault: 'mentions',
          notifyThreads: 'all',
          keywords: [],
          emailNotify: true,
        },
        limits: { maxFileSizeMb: 100 },
      }).success,
    ).toBe(true);
  });
});
