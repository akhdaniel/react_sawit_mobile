CREATE TABLE `pest_disease` (
	`id` integer PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`census_group` text,
	`sequence` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `open_finding` ADD `organism_id` integer;--> statement-breakpoint
ALTER TABLE `open_finding` ADD `palm_tree_qr` text;--> statement-breakpoint
ALTER TABLE `open_finding` ADD `tree_link` text;--> statement-breakpoint
ALTER TABLE `inspection_finding` ADD `organism_id` integer;--> statement-breakpoint
-- Entitas master baru (pest_disease) dan kolom baru open_finding: tarik ulang master penuh.
DELETE FROM sync_cursor;
