import type { z } from 'zod';

// 브리지 IPC 처리기 감싸기: 보낸 프레임이 웹 앱인지 확인하고, 인자를 Zod로 검증한다 (apps/desktop CLAUDE.md 보안)

export interface SenderInfo {
  senderFrame: { url: string; isMainFrame: boolean } | null;
}

export class BridgeIpcError extends Error {
  constructor(readonly code: 'UNTRUSTED_SENDER' | 'INVALID_ARGS') {
    super(code);
  }
}

export function guarded<S extends z.ZodType, R>(
  schema: S,
  isTrusted: (e: SenderInfo) => boolean,
  fn: (args: z.output<S>) => R,
): (e: SenderInfo, raw: unknown) => R {
  return (e, raw) => {
    if (!isTrusted(e)) throw new BridgeIpcError('UNTRUSTED_SENDER');
    const r = schema.safeParse(raw);
    if (!r.success) throw new BridgeIpcError('INVALID_ARGS');
    return fn(r.data);
  };
}
