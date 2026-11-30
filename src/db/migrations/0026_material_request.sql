CREATE TABLE `material_receipt` (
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
	`request_uuid` text NOT NULL,
	`lines` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE INDEX `material_receipt_request_idx` ON `material_receipt` (`request_uuid`);--> statement-breakpoint
CREATE TABLE `material_request` (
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
	`work_date` text NOT NULL,
	`afdeling_id` integer NOT NULL,
	`block_id` integer,
	`activity_id` integer,
	`lines` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE INDEX `material_request_date_idx` ON `material_request` (`work_date`);--> statement-breakpoint
CREATE INDEX `material_request_status_idx` ON `material_request` (`status`);--> statement-breakpoint
ALTER TABLE `afdeling` ADD `has_warehouse` integer;--> statement-breakpoint
ALTER TABLE `product` ADD `stock_estate` real;--> statement-breakpoint
ALTER TABLE `product` ADD `stock_afdeling` text;