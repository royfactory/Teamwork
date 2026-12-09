-- UX-07 users.locale: 'ko' | 'en' | NULL(브라우저 언어를 따른다). 기본값 'ko'는 그대로 둔다
ALTER TABLE "users" ALTER COLUMN "locale" DROP NOT NULL;--> statement-breakpoint
-- 지금까지는 바꾸는 API가 없어 'ko'(기본값)뿐이지만, 직접 넣은 값('en-US' 등)이 있으면 정리한다
UPDATE "users" SET "locale" = CASE
  WHEN lower("locale") LIKE 'en%' THEN 'en'
  WHEN lower("locale") LIKE 'ko%' THEN 'ko'
  ELSE NULL
END WHERE "locale" NOT IN ('ko', 'en');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_locale" CHECK ("users"."locale" IS NULL OR "users"."locale" IN ('ko', 'en')) NOT VALID;--> statement-breakpoint
ALTER TABLE "users" VALIDATE CONSTRAINT "users_locale";
