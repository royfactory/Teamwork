import { docMentions, type Doc, type MessageDto } from '@weave/shared';
import type { WsUser } from '../../stores/workspace';
import { MessageContent } from '@weave/editor';
import {
  Button,
  FileCard,
  IconButton,
  Menu,
  MessageItem,
  SystemMessageItem,
  ThreadSummary,
  Toolbar,
} from '@weave/ui';
import {
  AlertCircle,
  Link2,
  MessageSquareReply,
  MoreHorizontal,
  Pencil,
  SmilePlus,
  Trash2,
} from 'lucide-react';
import { emojiChar } from '../../lib/emoji';
import { relativeTime } from '../../lib/time';
import { ProfileTrigger } from '../presence/ProfileCard';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { useMessageCtx } from './MessageContext';
import { ReactionBar } from './ReactionBar';
import { Attachments } from '../files/Attachments';
import { avatarSrc } from '../../lib/avatar';
import { useWorkspaces } from '../../stores/workspace';
import { lazy, memo, Suspense, useState } from 'react';
import { t, type MessageKey } from '../../i18n';
import { fullLabel, timeLabel } from '../../lib/format';
import { displayName, plainName } from '../../lib/names';
import type { PendingMessage } from '../../stores/workspace';

/** 렌더러 안 문구 (코드블록 영역 이름, 복사 버튼) */
export const contentLabels = () => ({
  code: t('message.code'),
  copy: t('message.copyCode'),
  copied: t('message.copied'),
  privateChannel: t('channel.private'),
  unknownUser: t('message.unknownUser'),
});

/**
 * THR-03 "채널에도 보내기"로 채널 본문에 나온 답글: 위에 "스레드 답글: (루트 미리보기)"를 붙이고,
 * 누르면 그 스레드를 연다
 */
function ThreadReplyContext({ m }: { m: MessageDto }) {
  const ctx = useMessageCtx();
  const rootText = useWorkspaces(
    (s) =>
      s.byWs[ctx.wid]?.messages[m.channelId]?.items.find((x) => x.id === m.threadRootId)
        ?.contentText,
  );
  const preview = (rootText ?? t('thread.replyInUnknown')).slice(0, 80);
  return (
    <button
      type="button"
      onClick={() => ctx.openThread(m.threadRootId!)}
      aria-label={t('thread.replyInOpen', { text: preview })}
      className="mb-0.5 flex max-w-full items-center gap-1 truncate rounded-sm text-left text-xs text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
    >
      <MessageSquareReply size={12} aria-hidden />
      <span className="font-semibold">{t('thread.replyIn')}</span>
      <span className="truncate underline underline-offset-2">{preview}</span>
    </button>
  );
}

/** MSG-07 툴바 빠른 리액션 3개 */
export const QUICK_REACTIONS = ['thumbsup', 'white_check_mark', 'eyes'] as const;

/** MSG-03 나를(또는 @channel·@here로 모두를) 멘션한 메시지 */
export function mentionsMe(m: Pick<MessageDto, 'contentJson' | 'userId'>, me: string): boolean {
  if (!m.contentJson || m.userId === me) return false;
  const d = docMentions(m.contentJson);
  return d.userIds.includes(me) || d.channel || d.here;
}

// 편집용 작성기는 편집을 시작할 때 불러온다 (Tiptap은 별도 청크)
const Composer = lazy(() => import('./EditComposer'));

/** "김지은님", "김지은, 박서준님", 4명 이상이면 "김지은님 외 3명" (CH-04) */
export function peopleText(
  ids: string[],
  users: Record<string, WsUser>,
  key: 'member_joined' | 'member_left',
): string {
  const list = ids.map((id) => plainName(users[id]));
  if (list.length > 3 && key === 'member_joined')
    return t('system.joinedMany', { name: list[0]!, count: list.length - 1 });
  const names =
    list.length > 3
      ? t('system.andOthers', { name: list[0]!, count: list.length - 1 })
      : list.join(', ');
  return t(`system.${key}`, { names });
}

export function systemText(m: MessageDto, users: Record<string, WsUser>): string {
  const d = (m.systemData ?? {}) as { userIds?: string[]; userId?: string; new?: string | null };
  const actor = plainName(d.userId ? users[d.userId] : undefined);
  switch (m.systemType) {
    case 'member_joined':
    case 'member_left':
      return peopleText(d.userIds ?? [], users, m.systemType);
    case 'topic_changed':
      return d.new
        ? t('system.topic_changed', { actor, value: d.new })
        : t('system.topic_cleared', { actor });
    case 'renamed':
      return t('system.renamed', { actor, value: d.new ?? '' });
    case 'purpose_changed':
    case 'archived':
    case 'unarchived':
    case 'made_private':
      return t(`system.${m.systemType}` as MessageKey, { actor });
    default:
      return '';
  }
}

/** CH-04 연속된 참여 메시지를 한 줄로 */
export function JoinedRow({
  messages,
  userIds,
  users,
  timeZone,
}: {
  messages: MessageDto[];
  userIds: string[];
  users: Record<string, WsUser>;
  timeZone: string;
}) {
  const first = messages[0]!;
  return (
    <div data-seq={first.seq} id={`msg-${first.id}`}>
      <SystemMessageItem
        time={timeLabel(first.createdAt, timeZone)}
        timeTitle={fullLabel(first.createdAt, timeZone)}
        dateTime={first.createdAt}
      >
        {peopleText(userIds, users, 'member_joined')}
      </SystemMessageItem>
    </div>
  );
}

interface Props {
  message: MessageDto;
  grouped: boolean;
  users: Record<string, WsUser>;
  me: string;
  timeZone: string;
  canDelete: boolean;
  /** "여기부터 안 읽음으로 표시"를 보여줄지 (대화방 멤버일 때) */
  canMarkUnread: boolean;
  editing: boolean;
  highlighted: boolean;
  onEdit: (m: MessageDto) => void;
  onEditDone: () => void;
  onSaveEdit: (m: MessageDto, doc: Doc) => void;
  onDelete: (m: MessageDto) => void;
  onCopyLink: (m: MessageDto) => void;
  onMarkUnread: (m: MessageDto) => void;
  /** 스레드 패널 안의 답글·루트: 스레드 답장 버튼과 요약을 그리지 않는다 */
  inThread?: boolean;
}

export const MessageRow = memo(function MessageRow({
  message: m,
  grouped,
  users,
  me,
  timeZone,
  canDelete,
  canMarkUnread,
  editing,
  highlighted,
  onEdit,
  onEditDone,
  onSaveEdit,
  onDelete,
  onCopyLink,
  onMarkUnread,
  inThread,
}: Props) {
  const ctx = useMessageCtx();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const time = timeLabel(m.createdAt, timeZone);
  const title = fullLabel(m.createdAt, timeZone);
  if (m.kind === 'system')
    return (
      <div data-seq={m.seq} id={`msg-${m.id}`}>
        <SystemMessageItem time={time} timeTitle={title} dateTime={m.createdAt}>
          {systemText(m, users)}
        </SystemMessageItem>
      </div>
    );
  const author = users[m.userId!];
  const mine = m.userId === me;
  const deleted = m.deletedAt !== null;
  return (
    <div data-seq={m.seq} id={`msg-${m.id}`}>
      <MessageItem
        userId={m.userId!}
        authorName={displayName(author)}
        avatarUrl={avatarSrc(author, 36)}
        grouped={grouped}
        time={time}
        timeTitle={title}
        dateTime={m.createdAt}
        rowLabel={t('message.rowLabel', { name: displayName(author), time: title })}
        highlighted={highlighted}
        edited={!deleted && m.editedAt ? t('message.edited') : null}
        // MSG-05 "(편집됨)"에 마우스를 올리거나 포커스하면 편집 시각
        {...(!deleted && m.editedAt
          ? { editedTitle: t('message.editedAt', { time: fullLabel(m.editedAt, timeZone) }) }
          : {})}
        toolbarOpen={menuOpen || pickerOpen}
        mentioned={!deleted && mentionsMe(m, me)}
        statusEmoji={
          author?.statusEmoji ? (
            <span title={author.statusText ?? undefined}>
              {emojiChar(author.statusEmoji) ?? `:${author.statusEmoji}:`}
            </span>
          ) : null
        }
        renderAuthor={(node, part) => (
          // 아바타와 이름이 같은 카드를 연다: Tab 정지는 이름 하나만 (아바타는 마우스 전용)
          <ProfileTrigger
            user={author}
            wid={ctx.wid}
            myZone={timeZone}
            me={me}
            decorative={part === 'avatar'}
          >
            {node}
          </ProfileTrigger>
        )}
        extras={
          deleted && !m.replyCount ? null : (
            <>
              <ReactionBar m={m} />
              {!inThread && !m.threadRootId && m.replyCount > 0 && (
                <ThreadSummary
                  participants={(m.replyParticipantIds ?? []).map((id) => ({
                    userId: id,
                    name: displayName(users[id]),
                    avatarUrl: avatarSrc(users[id], 20),
                  }))}
                  replyLabel={t('thread.replies', { count: m.replyCount })}
                  lastReplyLabel={
                    m.lastReplyAt
                      ? t('thread.lastReply', { time: relativeTime(m.lastReplyAt) })
                      : null
                  }
                  viewLabel={t('thread.view')}
                  onOpen={() => ctx.openThread(m.id)}
                />
              )}
            </>
          )
        }
        toolbar={
          deleted || editing ? undefined : (
            // roving tabindex: Tab 한 번으로 들어와 ←/→로 옮긴다
            <Toolbar label={t('message.actions')} className="p-0.5">
              {ctx.isMember &&
                !ctx.readOnly &&
                QUICK_REACTIONS.map((e) => (
                  <IconButton
                    key={e}
                    label={t('message.reactWith', { emoji: `:${e}:` })}
                    icon={<span className="text-sm leading-none">{emojiChar(e) ?? `:${e}:`}</span>}
                    onClick={() => ctx.react(m, e)}
                  />
                ))}
              {ctx.isMember && !ctx.readOnly && (
                <EmojiPickerPopover
                  onOpenChange={setPickerOpen}
                  trigger={<IconButton label={t('message.react')} icon={<SmilePlus size={15} />} />}
                  onPick={(n) => ctx.react(m, n)}
                />
              )}
              {!inThread && !m.threadRootId && (
                <IconButton
                  label={t('message.reply')}
                  icon={<MessageSquareReply size={15} />}
                  onClick={() => ctx.openThread(m.id)}
                />
              )}
              <IconButton
                label={t('message.copyLink')}
                icon={<Link2 size={15} />}
                onClick={() => onCopyLink(m)}
              />
              {mine && !ctx.readOnly && (
                <IconButton
                  label={t('message.edit')}
                  icon={<Pencil size={15} />}
                  onClick={() => onEdit(m)}
                />
              )}
              {canDelete && (
                <IconButton
                  label={t('message.delete')}
                  icon={<Trash2 size={15} />}
                  onClick={() => onDelete(m)}
                />
              )}
              {canMarkUnread && (
                <Menu
                  label={t('message.more')}
                  onOpenChange={setMenuOpen}
                  trigger={
                    <IconButton label={t('message.more')} icon={<MoreHorizontal size={15} />} />
                  }
                  items={[
                    {
                      key: 'unread',
                      label: t('message.markUnread'),
                      onSelect: () => onMarkUnread(m),
                    },
                    { key: 'link', label: t('message.copyLink'), onSelect: () => onCopyLink(m) },
                  ]}
                />
              )}
            </Toolbar>
          )
        }
      >
        {deleted ? (
          <p className="text-fg-subtle italic">{t('message.deleted')}</p>
        ) : editing ? (
          <div className="my-1 rounded-lg border border-line-strong bg-canvas">
            <Suspense fallback={<div className="h-10" />}>
              <Composer
                ariaLabel={t('composer.editLabel')}
                placeholder=""
                wid={ctx.wid}
                broadcast={
                  ctx.channels[m.channelId]?.type === 'public' ||
                  ctx.channels[m.channelId]?.type === 'private'
                }
                initialContent={m.contentJson}
                emojiChar={emojiChar}
                autoFocus
                onSubmit={(doc) => {
                  onSaveEdit(m, doc);
                  return false;
                }}
                // MSG-05 편집 중 Esc는 취소
                onCancel={onEditDone}
              />
            </Suspense>
            <p className="px-3 pb-1 text-xs text-fg-subtle">{t('composer.editHint')}</p>
          </div>
        ) : (
          <>
            {!inThread && m.threadRootId && m.alsoSendToChannel && <ThreadReplyContext m={m} />}
            {m.contentText.trim() !== '' && (
              <MessageContent
                doc={m.contentJson}
                fallbackText={m.contentText}
                labels={contentLabels()}
                resolve={ctx.resolver}
              />
            )}
            {m.files && m.files.length > 0 && (
              <Attachments
                wid={ctx.wid}
                files={m.files}
                hasBody={m.contentText.trim() !== ''}
                canRemove={() => canDelete}
              />
            )}
          </>
        )}
      </MessageItem>
    </div>
  );
});

export function PendingRow({
  p,
  grouped,
  users,
  timeZone,
  onRetry,
  onDiscard,
}: {
  p: PendingMessage;
  grouped: boolean;
  users: Record<string, WsUser>;
  timeZone: string;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const author = users[p.userId];
  return (
    <MessageItem
      userId={p.userId}
      authorName={displayName(author)}
      grouped={grouped}
      time={timeLabel(p.createdAt, timeZone)}
      timeTitle={fullLabel(p.createdAt, timeZone)}
      dateTime={p.createdAt}
      status={p.status}
      footer={
        p.status === 'failed' ? (
          // 06 §5.2 failed: 색만이 아니라 아이콘 + 문구로 알린다
          <div role="alert" className="mt-1 flex items-center gap-2 text-xs text-fg-danger">
            <AlertCircle size={14} aria-hidden />
            {t('message.failed')}
            {p.error && <span>{p.error}</span>}
            <Button size="sm" variant="secondary" onClick={onRetry}>
              {t('message.resend')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDiscard}>
              {t('message.discard')}
            </Button>
          </div>
        ) : (
          // 06 §5.2 pending: 본문만 흐리게 하고 "전송 중…"을 보이는 caption으로
          <p className="mt-0.5 text-xs text-fg-subtle">{t('message.pendingCaption')}</p>
        )
      }
    >
      {p.contentText.trim() !== '' && (
        <MessageContent doc={p.contentJson} fallbackText={p.contentText} labels={contentLabels()} />
      )}
      {p.files && p.files.length > 0 && (
        <ul className="mt-1 flex flex-col gap-1">
          {p.files.map((f) => (
            <li key={f.id}>
              <FileCard name={f.name} mime={f.mime} size={f.size} />
            </li>
          ))}
        </ul>
      )}
    </MessageItem>
  );
}
