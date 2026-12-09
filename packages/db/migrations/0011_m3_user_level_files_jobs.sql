ALTER TABLE "files" ALTER COLUMN "workspace_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ALTER COLUMN "workspace_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_workspace_purpose" CHECK (("files"."workspace_id" IS NULL) = ("files"."purpose" = 'avatar'));