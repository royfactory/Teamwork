import { ConversationReadOnlyReason, type ChannelDto } from '@weave/shared';
import { ApiError } from '../api/client';
import { t } from '../i18n';
import { useWorkspaces } from '../stores/workspace';

/**
 * CH-06 (08 D-CH06) 읽기 전용 1:1 DM. 판단은 서버가 하고(ChannelDto.readOnlyReason), 화면은 그 값만 쓴다.
 * 값은 bootstrap과 channel.updated(상대 비활성화·재활성화·나가기·재가입)로 바뀐다
 */
export const readOnlyReasonOf = (
  c: Pick<ChannelDto, 'readOnlyReason'> | null | undefined,
): ConversationReadOnlyReason | null => c?.readOnlyReason ?? null;

/** 작성기 자리에 보이는 안내 */
export const readOnlyNotice = (reason: ConversationReadOnlyReason): string =>
  reason === 'peer_left' ? t('channel.readOnlyDmLeft') : t('channel.readOnlyDm');

/**
 * 쓰기가 CONVERSATION_READ_ONLY(403)로 거절되면 이벤트를 기다리지 않고 바로 읽기 전용으로 바꾼다
 * (channel.updated를 놓쳤거나 아직 오지 않았을 때). 같은 값을 다시 넣어도 결과가 같다(멱등)
 */
export function noteReadOnlyError(wid: string, channelId: string, e: unknown): boolean {
  if (!(e instanceof ApiError) || e.code !== 'CONVERSATION_READ_ONLY') return false;
  const store = useWorkspaces.getState();
  if (!store.byWs[wid]?.channels[channelId]) return true;
  const parsed = ConversationReadOnlyReason.safeParse(e.details?.reason);
  store.upsertChannel(wid, {
    id: channelId,
    readOnlyReason: parsed.success ? parsed.data : 'peer_deactivated',
  });
  return true;
}
