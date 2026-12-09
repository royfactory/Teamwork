import {
  applyLink,
  Composer,
  currentLink,
  submitComposer,
  toggleFormat,
  useFormatState,
  type ComposerProblem,
  type Editor,
  type FormatKind,
} from '@weave/editor';
import { docMentions, LIMITS, type ChannelDto, type Doc, type FileDto } from '@weave/shared';
import { Button, Checkbox, Dialog, FileCard, IconButton, TextField, Toolbar } from '@weave/ui';
import {
  Bold,
  Code,
  Italic,
  Link2,
  List,
  ListOrdered,
  Paperclip,
  SendHorizontal,
  Smile,
  SquareCode,
  Strikethrough,
} from 'lucide-react';
import { api } from '../../api/client';
import { errorText } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { focusInOtherField } from '../../lib/focusGuard';
import { displayName } from '../../lib/names';
import { draftKey, useWorkspaces } from '../../stores/workspace';
import { uploadSummary, useUploads } from '../../stores/uploads';
import {
  renderSuggestions,
  TypingIndicator,
  useDraft,
  useSuggestSource,
  useTypingSender,
} from './composerFeatures';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { useCallback, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { t, type MessageKey } from '../../i18n';

const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';

const BUTTONS: Array<{ kind: FormatKind; label: MessageKey; icon: ReactNode }> = [
  { kind: 'bold', label: 'composer.bold', icon: <Bold size={15} /> },
  { kind: 'italic', label: 'composer.italic', icon: <Italic size={15} /> },
  { kind: 'strike', label: 'composer.strike', icon: <Strikethrough size={15} /> },
  { kind: 'link', label: 'composer.link', icon: <Link2 size={15} /> },
  { kind: 'bulletList', label: 'composer.bulletList', icon: <List size={15} /> },
  { kind: 'orderedList', label: 'composer.orderedList', icon: <ListOrdered size={15} /> },
  { kind: 'code', label: 'composer.code', icon: <Code size={15} /> },
  { kind: 'codeBlock', label: 'composer.codeBlock', icon: <SquareCode size={15} /> },
];

/**
 * 06 §5.2 Composer: 서식 툴바(bg.subtle) · 에디터 · 하단(안내, 글자 수 경고, 전송 버튼).
 * MSG-01 비었거나 40,000자를 넘으면 전송 버튼을 끈다. Enter와 전송 버튼은 같은 처리(submitComposer)를 쓴다.
 * MSG-02 서식 툴바와 단축키(Ctrl/Cmd+B·I·Shift+X·E)
 */
export function ComposerBox({
  ariaLabel,
  placeholder,
  onSend,
  onArrowUpEmpty,
  editorRef,
  wid,
  channel,
  threadRootId = null,
  memberIds,
  autoFocus = true,
}: {
  ariaLabel: string;
  placeholder: string;
  onSend: (doc: Doc, opts: { alsoSendToChannel: boolean; files: FileDto[] }) => void;
  onArrowUpEmpty?: () => void;
  editorRef?: (e: Editor | null) => void;
  wid: string;
  channel: Pick<ChannelDto, 'id' | 'type' | 'memberCount'>;
  /** THR-01 스레드 답글 입력창 (THR-03 "채널에도 보내기"를 보여준다) */
  threadRootId?: string | null;
  /** MSG-03 대화방 멤버 (먼저 제안, 아니면 안내). 모르면 null */
  memberIds: ReadonlySet<string> | null;
  /** 한 화면에 작성기가 여러 개면(스레드 모아보기) false */
  autoFocus?: boolean;
}) {
  const isChannel = channel.type === 'public' || channel.type === 'private';
  const suggest = useSuggestSource(wid, memberIds, isChannel);
  const draft = useDraft(wid, channel.id, threadRootId);
  const sendTyping = useTypingSender(wid, channel.id, threadRootId);
  const [alsoSend, setAlsoSend] = useState(false);
  // MSG-03 비멤버 멘션 안내, 50명 초과 @channel·@here 확인
  const [notMember, setNotMember] = useState<{ userId: string; name: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDoc, setConfirmDoc] = useState<Doc | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [length, setLength] = useState(0);
  const [problem, setProblem] = useState<ComposerProblem | undefined>(undefined);
  const [linkOpen, setLinkOpen] = useState(false);
  const fmt = useFormatState(editor);
  // FILE-01 첨부: 작성기별 업로드 (대화방을 옮겨도 계속된다)
  const uploadKey = draftKey(channel.id, threadRootId);
  const uploads = useUploads((s) => s.byKey[uploadKey]);
  const maxMb = useWorkspaces((s) => s.byWs[wid]?.maxFileSizeMb ?? LIMITS.fileMaxSizeMbDefault);
  const { busy: uploading, files: readyFiles } = uploadSummary(uploads);
  const fileInput = useRef<HTMLInputElement>(null);
  // 거절 이유는 작성기의 live 영역(alert)이 알린다
  const addFiles = (list: File[]) => {
    if (list.length) useUploads.getState().add(wid, uploadKey, list, maxMb);
  };
  const tooLong = length > LIMITS.messageMaxLength;
  const hasContent = length > 0 || readyFiles.length > 0;
  // 업로드 중에는 보내지 않는다 (끝난 fileIds만 대기열에 넣는다)
  const canSend = hasContent && !uploading && !tooLong && !problem;

  const onEditor = useCallback(
    (e: Editor | null) => {
      setEditor(e);
      editorRef?.(e);
      // 작성기는 늦게 불러온다(lazy). 그사이 사용자가 다른 입력란(검색창 등)으로 갔으면 포커스를 빼앗지 않는다
      if (e && autoFocus)
        setTimeout(() => {
          if (!e.isDestroyed && !focusInOtherField()) e.commands.focus('end');
        }, 0);
    },
    [editorRef, autoFocus],
  );
  const deliver = (doc: Doc) => {
    const files = uploadSummary(useUploads.getState().byKey[uploadKey]).files;
    onSend(doc, { alsoSendToChannel: alsoSend, files });
    useUploads.getState().clear(uploadKey);
    draft.sent();
    setLength(0);
    setProblem(undefined);
    setAlsoSend(false);
  };
  /** false를 돌려주면 입력창을 비우지 않는다(확인 대화상자를 거칠 때) */
  const submit = (doc: Doc): boolean | void => {
    if (uploadSummary(useUploads.getState().byKey[uploadKey]).busy) {
      setNotice(t('file.waitUpload'));
      return false;
    }
    const m = docMentions(doc);
    // 서버는 사람 멘션 100명 초과를 400으로 거절한다 → 보내기 전에 막는다
    if (m.userIds.length > LIMITS.mentionTargetsMax) {
      setNotice(t('mention.tooMany', { max: LIMITS.mentionTargetsMax, count: m.userIds.length }));
      return false;
    }
    if (
      isChannel &&
      (m.channel || m.here) &&
      channel.memberCount > LIMITS.broadcastConfirmThreshold
    ) {
      setConfirmDoc(doc);
      return false;
    }
    deliver(doc);
  };
  const invite = async () => {
    if (!notMember) return;
    try {
      await api('POST', `/workspaces/${wid}/channels/${channel.id}/members`, {
        userIds: [notMember.userId],
      });
      setNotice(t('mention.invited', { name: notMember.name }));
    } catch (e) {
      setNotice(errorText(e));
    }
    setNotMember(null);
  };
  const insertEmoji = (name: string) =>
    editor
      ?.chain()
      .focus()
      .insertContent({ type: 'emoji', attrs: { name, char: emojiChar(name) ?? null } })
      .run();

  return (
    <div className="relative rounded-lg border border-line-strong bg-canvas focus-within:border-fg-subtle">
      <UploadLiveRegion uploadKey={uploadKey} />
      <Toolbar
        label={t('composer.format')}
        className="rounded-t-lg border-b border-line bg-subtle px-1 py-0.5"
      >
        {BUTTONS.map((b) => (
          <IconButton
            key={b.kind}
            label={t(b.label, { key: MOD })}
            icon={b.icon}
            pressed={fmt[b.kind]}
            disabled={!editor}
            // 버튼을 눌러도 작성기의 선택 영역을 잃지 않게
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!editor) return;
              if (b.kind === 'link') setLinkOpen(true);
              else toggleFormat(editor, b.kind);
            }}
            {...(b.kind === 'link' ? { 'aria-haspopup': 'dialog' as const } : {})}
          />
        ))}
        {/* MSG-04 이모지 선택기 버튼 */}
        <EmojiPickerPopover
          trigger={
            <IconButton label={t('emoji.button')} icon={<Smile size={15} />} disabled={!editor} />
          }
          onPick={insertEmoji}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            editor?.commands.focus();
          }}
        />
      </Toolbar>
      {(notMember || notice) && (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-line bg-highlight px-3 py-1.5 text-sm text-fg"
        >
          <span className="flex-1">
            {notMember ? t('mention.notMemberNotice', { name: notMember.name }) : notice}
          </span>
          {notMember && (
            <Button size="sm" variant="secondary" onClick={() => void invite()}>
              {t('mention.invite')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => (setNotMember(null), setNotice(null))}>
            {t('common.close')}
          </Button>
        </div>
      )}
      <Composer
        ariaLabel={ariaLabel}
        placeholder={placeholder}
        autoFocus={false}
        editorRef={onEditor}
        initialContent={draft.initial}
        emojiChar={emojiChar}
        onChange={(doc, n, p) => {
          setLength(n);
          setProblem(p);
          draft.onChange(doc);
        }}
        onSubmit={submit}
        onFiles={addFiles}
        allowEmptySubmit={readyFiles.length > 0 && !uploading}
        {...(onArrowUpEmpty ? { onArrowUpEmpty } : {})}
        suggest={suggest}
        renderSuggestions={renderSuggestions}
        onUserInput={sendTyping}
        onSuggestPicked={(it) => {
          const a = it.insert;
          if (
            isChannel &&
            memberIds &&
            a.type === 'mention' &&
            a.attrs.kind === 'user' &&
            !memberIds.has(a.attrs.userId)
          ) {
            const u = useWorkspaces.getState().byWs[wid]?.users[a.attrs.userId];
            setNotMember({ userId: a.attrs.userId, name: displayName(u) });
          }
        }}
      />
      {uploads && uploads.length > 0 && (
        <ul
          aria-label={t('file.attachments')}
          className="flex flex-wrap gap-2 border-t border-line px-3 py-2"
        >
          {uploads.map((u) => (
            <li key={u.key} className="w-full max-w-[280px]">
              <FileCard
                name={u.name}
                mime={u.mime}
                size={u.size}
                {...(u.state === 'error'
                  ? {
                      status: t('file.uploadFailed', { reason: uploadError(u.error) }),
                      error: true,
                      actions: (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => useUploads.getState().retry(wid, uploadKey, u.key)}
                          aria-label={t('file.retryNamed', { name: u.name })}
                        >
                          {t('common.retry')}
                        </Button>
                      ),
                    }
                  : u.state === 'done'
                    ? {}
                    : {
                        progress: u.progress,
                        progressLabel: t('file.uploading'),
                        status: t('file.uploading'),
                      })}
                onCancel={() => useUploads.getState().remove(wid, uploadKey, u.key)}
                cancelLabel={
                  u.state === 'done' || u.state === 'error'
                    ? t('file.detach')
                    : t('file.cancelUpload')
                }
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-3 border-t border-line bg-subtle px-3 py-1 text-xs text-fg-subtle">
        <IconButton
          label={t('file.attach')}
          icon={<Paperclip size={15} />}
          onClick={() => fileInput.current?.click()}
          className="-ml-1.5"
        />
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        {threadRootId && isChannel ? (
          <Checkbox
            className="min-w-0 flex-1 text-xs"
            label={t('thread.alsoSend')}
            checked={alsoSend}
            onChange={(e) => setAlsoSend(e.target.checked)}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate">{t('composer.hint')}</span>
        )}
        {tooLong && (
          <span role="status" className="font-semibold text-fg-danger">
            {t('composer.tooLong', { count: (length - LIMITS.messageMaxLength).toLocaleString() })}
          </span>
        )}
        {problem === 'tooComplex' && !tooLong && (
          <span role="status" className="font-semibold text-fg-danger">
            {t('composer.tooComplex')}
          </span>
        )}
        <Button
          size="sm"
          disabled={!canSend}
          onClick={() => editor && submitComposer(editor, submit, readyFiles.length > 0)}
        >
          <SendHorizontal size={14} aria-hidden />
          {t('composer.send')}
        </Button>
      </div>
      {linkOpen && editor && <LinkDialog editor={editor} onClose={() => setLinkOpen(false)} />}
      <TypingIndicator wid={wid} channelId={channel.id} threadRootId={threadRootId} />
      <Dialog
        open={!!confirmDoc}
        onOpenChange={(o) => !o && setConfirmDoc(null)}
        title={t('broadcast.title', { count: channel.memberCount })}
        description={t('broadcast.body')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDoc(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (confirmDoc) deliver(confirmDoc);
                setConfirmDoc(null);
                editor?.commands.clearContent(true);
              }}
            >
              {t('broadcast.send')}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </div>
  );
}

/**
 * FILE-01 작성기마다 늘 있는 낭독 영역: 거절은 alert, 완료·실패는 polite. 진행률은 읽지 않는다.
 * 영역이 처음부터 DOM에 있어야 스크린리더가 바뀐 내용을 읽는다
 */
function UploadLiveRegion({ uploadKey }: { uploadKey: string }) {
  const n = useUploads((s) => s.notices[uploadKey]);
  return (
    <>
      <div role="alert">
        {n?.kind === 'alert' && (
          <div
            key={n.id}
            className="flex items-center gap-2 border-b border-line bg-highlight px-3 py-1.5 text-sm text-fg"
          >
            <span className="flex-1">{n.text}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => useUploads.getState().dismiss(uploadKey)}
            >
              {t('common.close')}
            </Button>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {n?.kind === 'polite' ? <span key={n.id}>{n.text}</span> : null}
      </p>
    </>
  );
}

function uploadError(code: string | null): string {
  if (code === 'FILE_TOO_LARGE') return t('error.FILE_TOO_LARGE');
  if (code === 'FILE_TYPE_NOT_ALLOWED') return t('error.FILE_TYPE_NOT_ALLOWED');
  return t('file.uploadRetry');
}

/** MSG-02 링크 넣기: http/https/mailto만. 비우고 적용하면 링크를 지운다 */
function LinkDialog({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [url, setUrl] = useState(() => currentLink(editor));
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!applyLink(editor, url)) return setError(t('composer.linkInvalid'));
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('composer.linkTitle')}
      closeLabel={t('common.close')}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        editor.commands.focus();
      }}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label={t('composer.linkUrl')}
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          placeholder="https://"
          inputMode="url"
          autoFocus
          hint={t('composer.linkHint')}
          error={error}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit">{t('composer.linkApply')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
