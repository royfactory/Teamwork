import { describe, expect, it } from 'vitest';
import { formatSyncCursors, SYNC_CURSORS_MAX, SyncQuery } from './sync.js';

const W1 = '0193a5c4-1f2e-7a00-8000-000000000001';
const W2 = '0193a5c4-1f2e-7a00-8000-000000000002';

describe('RT-03 GET /sync?cursors= 계약', () => {
  it('RT-03 formatSyncCursors와 SyncQuery는 서로 되돌린다', () => {
    const cursors = { [W1]: 12, [W2]: 0 };
    expect(SyncQuery.parse({ cursors: formatSyncCursors(cursors) }).cursors).toEqual(cursors);
    expect(SyncQuery.parse({}).cursors).toEqual({});
  });

  it('RT-03 형식이 틀리거나 너무 많은 커서는 거절한다', () => {
    expect(SyncQuery.safeParse({ cursors: `${W1}:-1` }).success).toBe(false);
    expect(SyncQuery.safeParse({ cursors: 'not-a-uuid:1' }).success).toBe(false);
    expect(SyncQuery.safeParse({ cursors: `${W1}` }).success).toBe(false);
    const many = Array.from({ length: SYNC_CURSORS_MAX + 1 }, () => `${W1}:1`).join(',');
    expect(SyncQuery.safeParse({ cursors: many }).success).toBe(false);
  });
});
