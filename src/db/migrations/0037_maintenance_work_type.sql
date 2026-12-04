CREATE TABLE `maintenance_work_type` (
	`id` integer PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`work_unit` text NOT NULL,
	`material_usage` text NOT NULL,
	`allows_trees` integer NOT NULL,
	`sequence` integer NOT NULL
);
--> statement-breakpoint
-- Master baru (jenis perawatan): ulangi sinkron master penuh.
DELETE FROM `sync_cursor`;
