ALTER TABLE "episodes" ADD COLUMN "markers_source" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "markers_checked_at" timestamp with time zone;--> statement-breakpoint
-- Markers that exist already were set by an admin (or the demo seed): detection must never overwrite them.
UPDATE "episodes" SET "markers_source" = 'manual', "markers_checked_at" = now()
WHERE "intro_start_ms" IS NOT NULL OR "credits_start_ms" IS NOT NULL;
