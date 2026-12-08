// 03-requirements.md의 수치를 한 곳에 모은다. 값을 바꾸면 03 문서도 함께 고친다 (doc-sync).

export const LIMITS = {
  /** MSG-01 */ messageMaxLength: 40_000,
  /** MSG-02 문서 JSON 직렬화 길이 상한 (크기 증폭 방지, 보안 검토 3번) */ messageDocMaxChars: 120_000,
  /** MSG-02 문서 중첩 깊이 상한 (doc 포함) */ messageDocMaxDepth: 12,
  /** MSG-02 문서 전체 노드 수 상한 */ messageDocMaxNodes: 5_000,
  /** MSG-07 */ reactionMaxDistinctEmoji: 50,
  /** MSG-07 리액션 툴팁에 보여줄 사람 수 */ reactionTooltipUsers: 10,
  /** MSG-09 */ messagePageSize: 50,
  /** MSG-03 멘션·채널 링크 노드에 함께 저장하는 작성 시점 이름 */ mentionLabelMaxLength: 80,
  /** MSG-03 메시지 하나에서 멘션할 수 있는 사람 수 (중복 제외, @channel/@here는 따로) */ mentionTargetsMax: 100,
  /** MSG-04 `:` 뒤 이 글자 수부터 이모지 자동완성 */ emojiAutocompleteMinChars: 2,
  /** THR-01 스레드 답글 한 페이지 */ threadRepliesPageSize: 50,
  /** THR-05 스레드 모아보기 한 페이지 */ threadListPageSize: 20,
  /** THR-05 스레드 모아보기 항목마다 미리 보여주는 최근 답글 수 */ threadListPreviewReplies: 3,
  /** NOTI-02 Activity 한 페이지 */ activityPageSize: 30,
  /** NOTI-02 한 번에 읽음 처리할 수 있는 항목 수 */ activityReadBatchMax: 100,
  /** MSG-07 누른 사람 목록 한 페이지 */ reactionUsersPageSize: 50,
  /** MSG-10 bootstrap에 담는 임시 저장 최대 개수 (최근 수정순) */ draftsBootstrapMax: 200,
  /** SRCH-03 빠른 전환기 서버 결과 수 */ quickSwitchLimit: 20,
  /** PRES-01 한 연결이 presence.watch로 구독할 수 있는 사용자 수 */ presenceWatchMax: 500,
  /** WS-03 이메일 초대 한 번에 보낼 수 있는 주소 수 */ inviteEmailsPerRequest: 50,
  /** WS-03 초대 링크 최대 사용 횟수 상한 (null = 무제한) */ inviteLinkMaxUsesCap: 10_000,
  /** MSG-08 같은 사람 연속 메시지 묶음 */ messageGroupingWindowMs: 5 * 60_000,
  /** THR-02 */ threadSummaryParticipants: 5,
  /** CH-01 */ channelNameMaxLength: 80,
  /** CH-02 */ channelTopicMaxLength: 250,
  /** CH-02 */ channelPurposeMaxLength: 250,
  /** CH-07 (나 포함) */ groupDmMinMembers: 3,
  /** CH-07 (나 포함) */ groupDmMaxMembers: 9,
  /** MSG-03 이 인원을 넘는 채널에서 @channel/@here 확인 */ broadcastConfirmThreshold: 50,
  /** WS-01 */ workspaceNameMaxLength: 50,
  /** FILE-01 기본값. 워크스페이스 설정으로 바꿀 수 있다 */ fileMaxSizeMbDefault: 100,
  /** FILE-01 */ filesPerMessage: 10,
  /** AUTH-06 */ avatarMaxSizeMb: 5,
  /** PRES-03 */ statusTextMaxLength: 100,
  /** NOTI-03 */ notifyKeywordsMax: 20,
  /** NOTI-01 */ badgeCountCap: 99,
  /** SRCH-01 */ searchPageSize: 20,
  /** SRCH-05 */ recentSearchesMax: 10,
} as const;

export const TIMINGS = {
  /** PRES-02 */ typingSendIntervalMs: 3_000,
  /** PRES-02 */ typingExpireMs: 5_000,
  /** PRES-01 */ presenceAwayAfterMs: 10 * 60_000,
  /** PRES-01 */ presenceOfflineGraceMs: 30_000,
  /** RT-06 */ heartbeatIntervalMs: 30_000,
  /** RT-04 */ reconnectBackoffMinMs: 1_000,
  /** RT-04 */ reconnectBackoffMaxMs: 30_000,
  /** AUTH-02 */ accessTokenTtlMs: 15 * 60_000,
  /** AUTH-02 */ refreshTokenTtlMs: 30 * 24 * 60 * 60_000,
  /** 04 §7.1 */ realtimeTicketTtlMs: 30_000,
  /** NOTI-06 */ emailNotifyDelayMs: 15 * 60_000,
  /** WS-03 이메일 초대 링크 유효 기간 */ inviteEmailTtlMs: 7 * 24 * 60 * 60_000,
  /** MSG-10 임시 저장 PUT 디바운스 (클라이언트) */ draftSaveDebounceMs: 1_000,
} as const;

/** WS-03 초대 링크 만료 선택지 (null = 무제한) */
export const INVITE_LINK_EXPIRY_MS = {
  '1d': 24 * 60 * 60_000,
  '7d': 7 * 24 * 60 * 60_000,
  '30d': 30 * 24 * 60 * 60_000,
  never: null,
} as const;
export type InviteLinkExpiry = keyof typeof INVITE_LINK_EXPIRY_MS;

/**
 * PRES-03 상태 프리셋. emoji는 단축 이름(EMOJI_SHORTCODE), 문구는 웹 i18n 키로 표시한다.
 * duration은 기본 만료 선택지 (클라이언트가 사용자 시간대로 expiresAt을 계산해서 보낸다)
 */
export const STATUS_PRESETS = [
  { id: 'meeting', emoji: 'date', i18nKey: 'status.preset.meeting', duration: '1h' },
  { id: 'commuting', emoji: 'bus', i18nKey: 'status.preset.commuting', duration: '30m' },
  { id: 'sick', emoji: 'face_with_thermometer', i18nKey: 'status.preset.sick', duration: 'today' },
  { id: 'vacation', emoji: 'palm_tree', i18nKey: 'status.preset.vacation', duration: 'never' },
  { id: 'remote', emoji: 'house', i18nKey: 'status.preset.remote', duration: 'today' },
] as const;

/** PRES-03 만료 선택지 (UI). custom이면 사용자가 시각을 고른다 */
export const STATUS_DURATIONS = [
  'never',
  '30m',
  '1h',
  '4h',
  'today',
  'this_week',
  'custom',
] as const;
export type StatusDuration = (typeof STATUS_DURATIONS)[number];
