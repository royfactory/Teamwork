import type { ContentResolver } from '@weave/editor';
import type { MessageDto, SidebarChannelDto } from '@weave/shared';
import type { WsUser } from '../../stores/workspace';
import { createContext, useContext } from 'react';

/** 메시지 행이 함께 쓰는 값과 동작 (대화방 화면과 스레드 패널이 넣는다) */
export interface MessageCtx {
  wid: string;
  me: string;
  timeZone: string;
  users: Record<string, WsUser>;
  channels: Record<string, SidebarChannelDto>;
  isMember: boolean;
  /** CH-06 읽기 전용 DM: 리액션 추가·편집을 숨긴다(내 리액션 취소·삭제는 된다) */
  readOnly: boolean;
  /** THR-01 스레드 패널 열기 */
  openThread: (rootId: string) => void;
  /** MSG-07 리액션 토글 */
  react: (m: MessageDto, emoji: string) => void;
  resolver: ContentResolver;
}

export const MessageContext = createContext<MessageCtx | null>(null);

export function useMessageCtx(): MessageCtx {
  const c = useContext(MessageContext);
  if (!c) throw new Error('MessageContext가 없습니다');
  return c;
}
