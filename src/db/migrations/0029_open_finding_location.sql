ALTER TABLE `open_finding` ADD `lat` real;--> statement-breakpoint
ALTER TABLE `open_finding` ADD `lng` real;--> statement-breakpoint
-- Koordinat temuan baru dikirim master: tarik snapshot penuh sekali (temuan lama tidak berubah di server).
DELETE FROM `sync_cursor`;
