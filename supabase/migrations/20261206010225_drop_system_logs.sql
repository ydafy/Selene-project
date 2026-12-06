ALTER TABLE "public"."system_logs"
  DROP CONSTRAINT "system_logs_user_id_fkey";

-- reason: pre-launch, no writer or reader is left; errors go to Sentry and internal.ops_failures (#641)
-- squawk-ignore ban-drop-table
DROP TABLE "public"."system_logs";
