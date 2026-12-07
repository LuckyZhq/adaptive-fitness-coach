CREATE TABLE `exercise_sets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`record_id` text NOT NULL,
	`date` text NOT NULL,
	`source` text NOT NULL,
	`exercise` text NOT NULL,
	`set_index` integer NOT NULL,
	`reps` integer NOT NULL,
	`weight_kg` real NOT NULL,
	`rir` real,
	`is_warmup` integer NOT NULL DEFAULT 0,
	`is_maintenance` integer NOT NULL DEFAULT 0,
	`supersedes` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exercise_sets_record_id_unique` ON `exercise_sets` (`record_id`);
--> statement-breakpoint
CREATE TABLE `subjective_feedback` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`record_id` text NOT NULL,
	`date` text NOT NULL,
	`fatigue` real,
	`soreness` real,
	`pain` real,
	`pain_location` text,
	`soreness_by_area` text,
	`red_flag` integer NOT NULL DEFAULT 0,
	`note` text,
	`source` text NOT NULL,
	`supersedes` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subjective_feedback_record_id_unique` ON `subjective_feedback` (`record_id`);
--> statement-breakpoint
CREATE TABLE `advice_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`advice_id` text NOT NULL,
	`logged_at` integer NOT NULL,
	`skill_version` text NOT NULL,
	`plan_version` text NOT NULL,
	`inputs_summary` text NOT NULL,
	`flags` text NOT NULL,
	`recommendation` text NOT NULL,
	`user_action` text,
	`feedback` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `advice_log_advice_id_unique` ON `advice_log` (`advice_id`);
