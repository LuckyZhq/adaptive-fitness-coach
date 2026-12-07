CREATE TABLE `daily_health` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`garmin_steps` integer,
	`distance_m` integer,
	`total_kcal` real,
	`active_kcal` real,
	`resting_hr` integer,
	`max_hr` integer,
	`avg_stress` integer,
	`bb_high` integer,
	`bb_low` integer,
	`bb_charged` integer,
	`bb_drained` integer,
	`sleep_sec` integer,
	`deep_sec` integer,
	`light_sec` integer,
	`rem_sec` integer,
	`awake_sec` integer,
	`sleep_score` integer,
	`hrv_ms` integer,
	`hrv_weekly_ms` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_health_date_unique` ON `daily_health` (`date`);
