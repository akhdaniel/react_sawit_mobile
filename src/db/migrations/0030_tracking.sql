CREATE TABLE `track_point` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_uuid` text NOT NULL,
	`t` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`acc` real,
	`speed` real,
	`mocked` integer DEFAULT false NOT NULL,
	`batch_uuid` text
);
--> statement-breakpoint
CREATE INDEX `track_point_session_idx` ON `track_point` (`session_uuid`,`batch_uuid`);--> statement-breakpoint
CREATE TABLE `track_session` (
	`uuid` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`vehicle_id` integer,
	`spb_uuid` text,
	`started_at` text NOT NULL,
	`stop_at` text NOT NULL,
	`ended_at` text,
	`end_reason` text
);
--> statement-breakpoint
CREATE INDEX `track_session_user_idx` ON `track_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `track_batch` (
	`mobile_uuid` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`device_id` text NOT NULL,
	`created_trusted_at` text NOT NULL,
	`device_time_at` text NOT NULL,
	`time_source` text DEFAULT 'device' NOT NULL,
	`lat` real,
	`lng` real,
	`accuracy_m` real,
	`mocked` integer DEFAULT false NOT NULL,
	`rooted` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`reject_reason` text,
	`server_id` integer,
	`sent_at` text,
	`posted_at` text,
	`correction_of` text,
	`session_uuid` text NOT NULL,
	`vehicle_id` integer,
	`spb_uuid` text,
	`points` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `track_batch_session_idx` ON `track_batch` (`session_uuid`);--> statement-breakpoint
CREATE TABLE `tracking_consent` (
	`mobile_uuid` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`device_id` text NOT NULL,
	`created_trusted_at` text NOT NULL,
	`device_time_at` text NOT NULL,
	`time_source` text DEFAULT 'device' NOT NULL,
	`lat` real,
	`lng` real,
	`accuracy_m` real,
	`mocked` integer DEFAULT false NOT NULL,
	`rooted` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`reject_reason` text,
	`server_id` integer,
	`sent_at` text,
	`posted_at` text,
	`correction_of` text,
	`version` text NOT NULL,
	`accepted` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `pks` ADD `lat` real;--> statement-breakpoint
ALTER TABLE `pks` ADD `lng` real;--> statement-breakpoint
ALTER TABLE `pks` ADD `radius_m` integer;--> statement-breakpoint
-- Kolom lokasi PKS baru di master: tarik snapshot penuh sekali.
DELETE FROM `sync_cursor`;
