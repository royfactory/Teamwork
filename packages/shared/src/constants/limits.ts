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
  /** WS-05 워크스페이스 설정으로 정할 수 있는 파일 크기 한도의 상한(MB). 03 §17 Q5 확정 전 잠정 */ fileMaxSizeMbMax: 1024,
  /** WS-05 기본 채널(새 멤버 자동 참여) 수 */ defaultChannelsMax: 20,
  /** WS-05 워크스페이스 아이콘 원본 크기 */ workspaceIconMaxSizeMb: 5,
  /** ADM-01 관리자 멤버 목록 한 페이지 */ adminMembersPageSize: 50,
  /** FILE-01 */ filesPerMessage: 10,
  /** FILE-01 05 files.name */ fileNameMaxLength: 255,
  /** FILE-04 대화방 파일 목록 한 페이지 */ channelFilesPageSize: 30,
  /** FILE-02/03 서명 URL을 한 번에 받을 수 있는 수 */ fileUrlsBatchMax: 100,
  /** AUTH-06 */ avatarMaxSizeMb: 5,
  /** PRES-03 */ statusTextMaxLength: 100,
  /** NOTI-03 */ notifyKeywordsMax: 20,
  /** NOTI-01 */ badgeCountCap: 99,
  /** SRCH-01 */ searchPageSize: 20,
  /** SRCH-05 */ recentSearchesMax: 10,
  /** SRCH-01 검색어 길이 (05 recent_searches.query) */ searchQueryMaxLength: 200,
  /** SRCH-01 검색어에 넣을 수 있는 단어·"문구" 수 (합쳐서) */ searchTermsMax: 10,
  /** SRCH-02 from: 사람 수, in: 대화방 수 (각각) */ searchModifierTargetsMax: 10,
  /** NOTI-04 알림 본문 미리보기 */ notificationPreviewMaxLength: 100,
  /** NOTI-03 키워드 하나의 길이 */ notifyKeywordMaxLength: 50,
  /** NOTI-04 사용자당 Web Push 구독 수 (기기·브라우저마다 하나) */ pushSubscriptionsPerUser: 20,
  /**
   * RT-03 GET /sync 응답 한 번의 이벤트 크기 합계 상한(바이트, 이벤트 JSON 기준). 넘기 전에 멈추고 hasMore.
   * 이벤트 하나가 이보다 커도 응답마다 최소 한 건은 보낸다 (04 §7.5)
   */
  syncResponseMaxBytes: 1_000_000,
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
  /** FILE-01 Presigned 업로드 URL 유효 기간 (04 §8.3) */ uploadUrlTtlMs: 15 * 60_000,
  /** FILE-03 다운로드 서명 URL 유효 기간 */ downloadUrlTtlMs: 5 * 60_000,
  /** FILE-02 썸네일 서명 URL 유효 기간 (브라우저 캐시를 위해 재사용) */ thumbUrlTtlMs: 60 * 60_000,
  /**
   * AUTH-06 아바타 URL 만료 단위 (04 §8.3). 만료 = 발급 시각을 이 단위로 내림 + 2단위:
   * 같은 날에는 같은 URL(캐시 유지), 받은 뒤 24~48시간 유효. bootstrap·user.updated로 새로 받는다
   */
  avatarUrlBucketMs: 24 * 60 * 60_000,
  /** FILE-01 메시지에 붙지 않은 업로드를 정리하기까지 */ unattachedFileTtlMs: 24 * 60 * 60_000,
  /** FILE-05 삭제한 파일을 스토리지에서 지우기까지 유예 */ deletedFileGraceMs: 24 * 60 * 60_000,
  /** SRCH-06 작성·편집·삭제가 검색에 반영되기까지 (목표) */ searchIndexDelayMs: 5_000,
  /** NOTI-06 같은 사용자에게 이메일 알림은 이 간격에 한 통 */ emailNotifyIntervalMs: 60 * 60_000,
  /** MSG-10 임시 저장 PUT 디바운스 (클라이언트) */ draftSaveDebounceMs: 1_000,
  /** WS-05 slug를 바꾼 뒤 이전 slug로 들어와도 새 slug로 보내는 기간 (그동안 다른 워크스페이스가 쓸 수 없다) */
  slugRedirectTtlMs: 30 * 24 * 60 * 60_000,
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

/** FILE-02 썸네일 크기(긴 변, px). 05 files.thumb_sizes */
export const THUMB_SIZES = [360, 720, 1440] as const;
export type ThumbSize = (typeof THUMB_SIZES)[number];

/** AUTH-06 아바타 크기(정사각형, px) */
export const AVATAR_SIZES = [32, 72, 192] as const;
export type AvatarSize = (typeof AVATAR_SIZES)[number];

/** FILE-02 썸네일을 만드는 이미지 형식, AUTH-06 아바타로 받는 형식 */
export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

/** FILE-06 인라인으로 보여주지 않고 항상 첨부(다운로드)로 내려보내는 형식 */
export const ATTACHMENT_ONLY_MIME_TYPES = [
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'text/xml',
  'application/xml',
] as const;

/** NOTI-05 방해금지 선택지 (UI). custom이면 사용자가 시각을 고른다. 끝 시각은 클라이언트가 사용자 시간대로 계산해 보낸다 */
export const DND_PRESETS = ['30m', '1h', '2h', 'tomorrow', 'custom'] as const;
export type DndPreset = (typeof DND_PRESETS)[number];

/** NOTI-05 요일 키 (05 users.dnd_schedule) */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
