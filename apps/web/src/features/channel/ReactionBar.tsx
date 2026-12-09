import type { MessageDto } from '@weave/shared';
import { ReactionAddChip, ReactionChip } from '@weave/ui';
import { t } from '../../i18n';
import { emojiChar } from '../../lib/emoji';
import { displayName } from '../../lib/names';
import { reactedByMe } from '../../stores/messages';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { useMessageCtx } from './MessageContext';

/** MSG-07 툴팁 "김지은, 박서연 외 3명님이 :tada:(으)로 반응했습니다" — 앞쪽 최대 10명 + 나머지 수 */
export function reactionTooltip(
  userIds: string[],
  count: number,
  emoji: string,
  name: (id: string) => string,
): string {
  const shown = userIds.slice(0, 10);
  const rest = count - shown.length;
  return t('reaction.tooltip', {
    names: shown.map(name).join(', '),
    others: rest > 0 ? t('reaction.others', { count: rest }) : '',
    emoji,
  });
}

/** MSG-07 메시지 아래 리액션 줄: 칩(이모지·수·내가 누름) + 추가(+) */
export function ReactionBar({ m }: { m: MessageDto }) {
  const ctx = useMessageCtx();
  const list = m.reactions ?? [];
  if (list.length === 0 || m.deletedAt) return null;
  const name = (id: string) => displayName(ctx.users[id]);
  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-1"
      role="group"
      aria-label={t('message.react')}
    >
      {list.map((r) => {
        const mine = reactedByMe(r, ctx.me);
        return (
          <ReactionChip
            key={r.emoji}
            emoji={emojiChar(r.emoji) ?? `:${r.emoji}:`}
            count={r.count}
            mine={mine}
            label={t('reaction.label', {
              emoji: r.emoji,
              count: r.count,
              mine: mine ? t('reaction.mine') : '',
            })}
            tooltip={reactionTooltip(r.userIds, r.count, r.emoji, name)}
            // CH-06 읽기 전용 DM: 새 리액션은 막고 내 리액션 취소만 된다
            disabled={!ctx.isMember || (ctx.readOnly && !mine)}
            onToggle={() => ctx.react(m, r.emoji)}
          />
        );
      })}
      {ctx.isMember && !ctx.readOnly && (
        <EmojiPickerPopover
          trigger={<ReactionAddChip label={t('message.react')} />}
          onPick={(n) => ctx.react(m, n)}
        />
      )}
    </div>
  );
}
