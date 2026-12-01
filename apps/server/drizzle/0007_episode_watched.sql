ALTER TABLE "watch_progress" ADD COLUMN "watched_at" timestamp with time zone;--> statement-breakpoint
-- Items finished before this column existed: finished now, or a past viewing in the history that covered 90%.
UPDATE "watch_progress" SET "watched_at" = "updated_at" WHERE "completed";--> statement-breakpoint
UPDATE "watch_progress" AS wp SET "watched_at" = h.last_at
FROM (
  SELECT "profile_id", "title_id", "episode_id", max("watched_ms") AS watched_ms, max("watched_at") AS last_at
  FROM "watch_history" GROUP BY "profile_id", "title_id", "episode_id"
) AS h
WHERE wp."watched_at" IS NULL AND wp."duration_ms" > 0
  AND h."profile_id" = wp."profile_id" AND h."title_id" = wp."title_id"
  AND h."episode_id" IS NOT DISTINCT FROM wp."episode_id"
  AND h.watched_ms >= wp."duration_ms" * 0.9;
