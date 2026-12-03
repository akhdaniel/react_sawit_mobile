CREATE TABLE `daily_summary` (
	`afdeling_id` integer NOT NULL,
	`work_date` text NOT NULL,
	`data` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`afdeling_id`, `work_date`)
);
