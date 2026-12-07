ALTER TABLE `daily_health` ADD COLUMN `sleep_start_iso` text;
--> statement-breakpoint
ALTER TABLE `daily_health` ADD COLUMN `sleep_end_iso` text;
--> statement-breakpoint
ALTER TABLE `daily_health` ADD COLUMN `awake_count` integer;
--> statement-breakpoint
ALTER TABLE `daily_health` ADD COLUMN `sleep_need_min` integer;
--> statement-breakpoint
ALTER TABLE `daily_health` ADD COLUMN `bb_charge_overnight` integer;
