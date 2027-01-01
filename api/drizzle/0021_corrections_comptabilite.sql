ALTER TABLE `ledger_assets` ADD `origin` text;--> statement-breakpoint
ALTER TABLE `ledger_assets` ADD `booked_from` text;--> statement-breakpoint
UPDATE `ledger_assets` SET `origin` = (SELECT `source_key` FROM `ledger_entries` WHERE `id` = `entry_id`);
