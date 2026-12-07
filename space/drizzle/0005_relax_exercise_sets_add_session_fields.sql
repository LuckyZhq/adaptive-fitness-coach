CREATE TABLE `exercise_sets_new` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`record_id` text NOT NULL,
	`date` text NOT NULL,
	`source` text NOT NULL,
	`exercise` text NOT NULL,
	`set_index` integer,
	`reps` integer,
	`weight_kg` real,
	`rir` real,
	`is_warmup` integer NOT NULL DEFAULT 0,
	`is_maintenance` integer NOT NULL DEFAULT 0,
	`supersedes` text,
	`duration_min` integer,
	`muscle_group` text,
	`garmin_activity_id` text,
	`note` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `exercise_sets_new` (`id`, `session_id`, `record_id`, `date`, `source`, `exercise`, `set_index`, `reps`, `weight_kg`, `rir`, `is_warmup`, `is_maintenance`, `supersedes`, `created_at`) SELECT `id`, `session_id`, `record_id`, `date`, `source`, `exercise`, `set_index`, `reps`, `weight_kg`, `rir`, `is_warmup`, `is_maintenance`, `supersedes`, `created_at` FROM `exercise_sets`;
--> statement-breakpoint
DROP TABLE `exercise_sets`;
--> statement-breakpoint
ALTER TABLE `exercise_sets_new` RENAME TO `exercise_sets`;
--> statement-breakpoint
CREATE UNIQUE INDEX `exercise_sets_record_id_unique` ON `exercise_sets` (`record_id`);
