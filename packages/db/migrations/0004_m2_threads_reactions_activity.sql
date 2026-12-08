CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_kind" CHECK (kind IN ('notify.message', 'notify.reaction'))
);
--> statement-breakpoint
ALTER TABLE "message_mentions" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "thread_root_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "actor_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "actor_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_due" ON "jobs" USING btree ("run_at");--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reactions_by_time" ON "reactions" USING btree ("message_id","emoji","created_at");--> statement-breakpoint
CREATE INDEX "drafts_mine" ON "drafts" USING btree ("user_id","workspace_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_actor_count" CHECK ("activities"."actor_count" >= 1);--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_actor_ids_max" CHECK (cardinality("activities"."actor_ids") <= 10);