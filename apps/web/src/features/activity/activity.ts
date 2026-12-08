import type { ActivityDto, ActivityFilter } from '@weave/shared';
import { t } from '../../i18n';

/** NOTI-02 화면 필터 (멘션 = mention + channel_mention) */
export function matchesFilter(a: ActivityDto, f: ActivityFilter): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'mentions':
      return a.kind === 'mention' || a.kind === 'channel_mention';
    case 'reactions':
      return a.kind === 'reaction';
    case 'threads':
      return a.kind === 'thread_reply';
  }
}

/** 스토어의 항목을 필터로 거르고 최신순 */
export function visibleActivity(
  all: Record<string, ActivityDto>,
  f: ActivityFilter,
): ActivityDto[] {
  return Object.values(all)
    .filter((a) => matchesFilter(a, f))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** "김지은님 외 2명이 :tada:(으)로 반응했습니다" */
export function activityTitle(a: ActivityDto, name: (id: string | null) => string): string {
  const actor = name(a.actorId);
  switch (a.kind) {
    case 'reaction':
      return t('activity.kind.reaction', {
        actor,
        others: a.actorCount > 1 ? t('activity.others', { count: a.actorCount - 1 }) : '',
        emoji: a.emoji ?? '',
      });
    case 'mention':
      return t('activity.kind.mention', { actor });
    case 'channel_mention':
      return t('activity.kind.channel_mention', { actor });
    case 'thread_reply':
      return t('activity.kind.thread_reply', { actor });
  }
}
