import { useQuery, useQueryClient } from '@tanstack/react-query';
import { avatarSrc } from '../../lib/avatar';
import type { ChannelDto, ChannelMemberDto } from '@weave/shared';
import {
  Avatar,
  Button,
  Dialog,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextField,
} from '@weave/ui';
import { ChannelFiles } from '../files/ChannelFiles';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { updateChannelPrefs } from '../../api/channelPrefs';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, t } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { displayName } from '../../lib/names';
import { activeUsers, useWorkspaces } from '../../stores/workspace';
import { qk } from '../shell/useWorkspaceData';
import { UserPicker } from './UserPicker';

/**
 * 채널 정보: 이름·주제·설명 편집, 비공개로 전환(CH-02), 멤버 목록·검색·추가·내보내기·나가기(CH-04),
 * 음소거(CH-08), 보관(CH-05). 권한 판단은 서버가 한다(여기서는 버튼을 숨기기만 한다)
 */
export function ChannelDetailsDialog({
  open,
  onOpenChange,
  wid,
  channel,
  isMember,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  wid: string;
  channel: ChannelDto;
  isMember: boolean;
}) {
  const ws = useWorkspaces((s) => s.byWs[wid])!;
  const me = ws.me.userId;
  const admin = ws.me.role !== 'member';
  const canManage = admin || channel.createdBy === me;
  const [name, setName] = useState(channel.name ?? '');
  const [topic, setTopic] = useState(channel.topic ?? '');
  const [purpose, setPurpose] = useState(channel.purpose ?? '');
  const [adding, setAdding] = useState<string[] | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [memberQuery, setMemberQuery] = useState('');
  // UX-03 위험한 동작(나가기·보관·내보내기·비공개 전환)은 확인 대화상자를 거친다
  const [confirm, setConfirm] = useState<{
    title: string;
    body: string;
    action: string;
    run: () => Promise<void> | void;
  } | null>(null);
  const muted = ws.channels[channel.id]?.muted ?? false;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const members = useQuery({
    queryKey: qk.members(wid, channel.id),
    queryFn: () =>
      api<ChannelMemberDto[]>('GET', `/workspaces/${wid}/channels/${channel.id}/members`),
    enabled: open,
  });

  const run = async (fn: () => Promise<unknown>, ok = t('dialog.details.saved')) => {
    try {
      await fn();
      setMessage({ ok: true, text: ok });
      void members.refetch();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) });
    }
  };
  const save = () =>
    run(async () => {
      const body = {
        ...(name !== (channel.name ?? '') ? { name } : {}),
        ...(topic !== (channel.topic ?? '') ? { topic } : {}),
        ...(purpose !== (channel.purpose ?? '') ? { purpose } : {}),
      };
      const c = await api<ChannelDto>('PATCH', `/workspaces/${wid}/channels/${channel.id}`, body);
      useWorkspaces.getState().upsertChannel(wid, c);
      setName(c.name ?? '');
    });
  const leave = () =>
    run(async () => {
      await api('DELETE', `/workspaces/${wid}/channels/${channel.id}/members/${me}`);
      useWorkspaces.getState().removeChannel(wid, channel.id);
      onOpenChange(false);
      navigate(`/w/${wid}`);
    });
  const archive = (archived: boolean) =>
    run(async () => {
      const c = await api<ChannelDto>(
        'POST',
        `/workspaces/${wid}/channels/${channel.id}/${archived ? 'archive' : 'unarchive'}`,
      );
      if (archived) useWorkspaces.getState().removeChannel(wid, channel.id);
      else useWorkspaces.getState().upsertChannel(wid, c);
      void qc.invalidateQueries({ queryKey: qk.browse(wid) });
      onOpenChange(false);
      navigate(archived ? `/w/${wid}` : `/w/${wid}/c/${channel.id}`);
    });
  const makePrivate = () =>
    run(async () => {
      const c = await api<ChannelDto>(
        'POST',
        `/workspaces/${wid}/channels/${channel.id}/make-private`,
      );
      useWorkspaces.getState().upsertChannel(wid, c);
      void qc.invalidateQueries({ queryKey: qk.browse(wid) });
    }, t('dialog.details.madePrivate'));
  const memberIds = (members.data ?? []).map((m) => m.userId);
  const term = memberQuery.trim().toLowerCase();
  const shownMembers = term
    ? memberIds.filter((id) => {
        const u = ws.users[id];
        return [u?.name, u?.displayName, u?.title, u?.email].some((v) =>
          v?.toLowerCase().includes(term),
        );
      })
    : memberIds;
  const canMakePrivate =
    admin && channel.type === 'public' && !channel.isGeneral && !channel.archivedAt;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('dialog.details.title')}
      closeLabel={t('common.close')}
      size="md"
    >
      <Tabs defaultValue="about">
        <TabsList label={t('dialog.details.tabs')}>
          <TabsTrigger value="about">{t('dialog.details.about')}</TabsTrigger>
          <TabsTrigger value="files">{t('dialog.details.files')}</TabsTrigger>
        </TabsList>
        <TabsContent value="files">
          <ChannelFiles wid={wid} channelId={channel.id} onNavigate={() => onOpenChange(false)} />
        </TabsContent>
        <TabsContent value="about">
          <div className="flex flex-col gap-4">
            {message && (
              <p
                role={message.ok ? 'status' : 'alert'}
                className={`rounded-md px-3 py-2 text-sm ${message.ok ? 'bg-mention text-fg' : 'bg-highlight text-fg'}`}
              >
                {message.text}
              </p>
            )}
            {isMember && !channel.archivedAt && (
              <>
                {canManage && !channel.isGeneral && (
                  <TextField
                    label={t('dialog.details.name')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                )}
                <TextField
                  label={t('dialog.details.topic')}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  maxLength={250}
                />
                <TextField
                  label={t('dialog.details.purpose')}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  maxLength={250}
                />
                <div className="flex justify-end">
                  <Button onClick={save}>{t('common.save')}</Button>
                </div>
              </>
            )}
            {isMember && (
              <Switch
                label={t('dialog.details.mute')}
                description={t('dialog.details.muteHint')}
                checked={muted}
                onCheckedChange={(v) =>
                  void updateChannelPrefs(wid, channel.id, { muted: v }).catch((e) =>
                    setMessage({ ok: false, text: errorText(e) }),
                  )
                }
              />
            )}
            <section aria-labelledby="members-title">
              <div className="flex items-center justify-between">
                <h3 id="members-title" className="text-sm font-bold text-fg">
                  {t('dialog.details.members')} ({memberIds.length})
                </h3>
                {isMember && !channel.archivedAt && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setAdding(adding ? null : [])}
                  >
                    {t('dialog.details.addMember')}
                  </Button>
                )}
              </div>
              {adding && (
                <div className="mt-2 rounded-lg border border-line p-3">
                  <UserPicker
                    users={activeUsers(ws)}
                    selected={adding}
                    exclude={memberIds}
                    label={t('dialog.details.addMemberSearch')}
                    onToggle={(id) =>
                      setAdding((s) => (s!.includes(id) ? s!.filter((x) => x !== id) : [...s!, id]))
                    }
                  />
                  <div className="mt-2 flex justify-end">
                    <Button
                      size="sm"
                      disabled={adding.length === 0}
                      onClick={() =>
                        run(() =>
                          api('POST', `/workspaces/${wid}/channels/${channel.id}/members`, {
                            userIds: adding,
                          }),
                        ).then(() => setAdding(null))
                      }
                    >
                      {t('dialog.details.addMember')}
                    </Button>
                  </div>
                </div>
              )}
              {memberIds.length > 0 && (
                <TextField
                  className="mt-2"
                  type="search"
                  label={t('dialog.details.memberSearch')}
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                />
              )}
              {term && shownMembers.length === 0 && (
                <p className="py-2 text-sm text-fg-muted">{t('dialog.details.memberEmpty')}</p>
              )}
              <ul className="mt-2 max-h-60 overflow-y-auto" aria-labelledby="members-title">
                {shownMembers.map((id) => (
                  <li key={id} className="flex items-center gap-2 py-1">
                    <Avatar
                      userId={id}
                      name={ws.users[id]?.name ?? '?'}
                      src={avatarSrc(ws.users[id], 24)}
                      size={24}
                    />
                    <span className="flex-1 text-sm text-fg">
                      {displayName(ws.users[id])}
                      {/* PRES-03 멤버 목록에도 상태 이모지 (마우스를 올리면 문구) */}
                      {ws.users[id]?.statusEmoji && (
                        <span className="ml-1" title={ws.users[id]!.statusText ?? undefined}>
                          {emojiChar(ws.users[id]!.statusEmoji!) ??
                            `:${ws.users[id]!.statusEmoji}:`}
                        </span>
                      )}
                    </span>
                    {canManage && id !== me && !channel.isGeneral && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setConfirm({
                            title: t('dialog.details.removeTitle', {
                              name: displayName(ws.users[id]),
                            }),
                            body: t('dialog.details.removeBody'),
                            action: t('dialog.details.remove'),
                            run: () =>
                              run(() =>
                                api(
                                  'DELETE',
                                  `/workspaces/${wid}/channels/${channel.id}/members/${id}`,
                                ),
                              ),
                          })
                        }
                      >
                        {t('dialog.details.remove')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            {!channel.isGeneral && (
              <div className="flex justify-between gap-2 border-t border-line pt-4">
                {isMember && !channel.archivedAt ? (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setConfirm({
                        title: t('dialog.details.leaveTitle', { name: channel.name ?? '' }),
                        body: t('dialog.details.leaveBody'),
                        action: t('dialog.details.leave'),
                        run: leave,
                      })
                    }
                  >
                    {t('dialog.details.leave')}
                  </Button>
                ) : (
                  <span />
                )}
                {canMakePrivate && (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setConfirm({
                        title: t('dialog.details.makePrivateTitle', { name: channel.name ?? '' }),
                        body: t('dialog.details.makePrivateBody'),
                        action: t('dialog.details.makePrivate'),
                        run: makePrivate,
                      })
                    }
                  >
                    <Lock size={14} aria-hidden /> {t('dialog.details.makePrivate')}
                  </Button>
                )}
                {canManage && !channel.archivedAt && (
                  <Button
                    variant="danger"
                    onClick={() =>
                      setConfirm({
                        title: t('dialog.details.archiveTitle', { name: channel.name ?? '' }),
                        body: t('dialog.details.archiveBody'),
                        action: t('dialog.details.archive'),
                        run: () => archive(true),
                      })
                    }
                  >
                    {t('dialog.details.archive')}
                  </Button>
                )}
                {admin && channel.archivedAt && (
                  <Button onClick={() => archive(false)}>{t('dialog.details.unarchive')}</Button>
                )}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.title ?? ''}
        description={confirm?.body ?? ''}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                const c = confirm;
                setConfirm(null);
                await c?.run();
              }}
            >
              {confirm?.action}
            </Button>
          </>
        }
      >
        {null}
      </Dialog>
    </Dialog>
  );
}
