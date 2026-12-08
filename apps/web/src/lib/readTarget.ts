/**
 * NOTI-01 자동 읽음 처리 목표 seq: "화면에 보이는 마지막 메시지까지".
 * 맨 아래이고 끝까지 불러왔으면 대화방의 마지막 seq(보이지 않는 스레드 답글·시스템 메시지 포함)까지.
 * 위치가 아직 정해지지 않았으면(atBottom === null) 0 → 읽음 처리하지 않는다
 */
export function readTarget(o: {
  atBottom: boolean | null;
  hasMoreAfter: boolean;
  channelLastSeq: number;
  visibleSeq: number;
}): number {
  if (o.atBottom === null) return 0;
  if (o.atBottom && !o.hasMoreAfter) return Math.max(o.channelLastSeq, o.visibleSeq);
  return o.visibleSeq;
}
