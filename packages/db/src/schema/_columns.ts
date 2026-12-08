import { customType, timestamp, uuid } from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';

// 05 §1 공통 규칙: PK는 UUIDv7(애플리케이션 생성), 시각은 timestamptz(UTC)

/** citext — 대소문자 구분 없는 텍스트 (이메일, slug, 도메인) */
export const citext = customType<{ data: string }>({ dataType: () => 'citext' });

export const id = () =>
  uuid()
    .primaryKey()
    .$defaultFn(() => uuidv7());

export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const updatedAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const tstz = () => timestamp({ withTimezone: true });

/** CHECK 제약용: col IN ('a','b') */
export const oneOf = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');
