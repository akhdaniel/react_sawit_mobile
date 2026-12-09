CREATE TABLE `face_model` (
	`id` integer PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`embedding_size` integer NOT NULL,
	`threshold` real NOT NULL,
	`margin` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `face_template` (
	`id` integer PRIMARY KEY NOT NULL,
	`employee_id` integer NOT NULL,
	`model_version` text NOT NULL,
	`embeddings` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `face_template_employee_idx` ON `face_template` (`employee_id`);--> statement-breakpoint
CREATE TABLE `face_enrollment` (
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
	`employee_id` integer NOT NULL,
	`model_version` text NOT NULL,
	`embeddings` text NOT NULL,
	`quality` real,
	`photo_ids` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `face_enrollment_employee_idx` ON `face_enrollment` (`employee_id`);--> statement-breakpoint
CREATE INDEX `face_enrollment_status_idx` ON `face_enrollment` (`status`);--> statement-breakpoint
ALTER TABLE `employee` ADD `face_consent` integer;--> statement-breakpoint
ALTER TABLE `estate` ADD `face_mode` text;--> statement-breakpoint
ALTER TABLE `attendance` ADD `face_status` text;--> statement-breakpoint
ALTER TABLE `attendance` ADD `face_score` real;--> statement-breakpoint
ALTER TABLE `attendance` ADD `face_model_version` text;--> statement-breakpoint
ALTER TABLE `attendance` ADD `liveness_passed` integer;--> statement-breakpoint
ALTER TABLE `attendance` ADD `face_override_reason` text;--> statement-breakpoint
-- Master baru (model dan data wajah) serta kolom estate/karyawan untuk wajah: ulangi sinkron master penuh.
DELETE FROM `sync_cursor`;
