CREATE TABLE `tej_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`period` text NOT NULL,
	`act` integer NOT NULL,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`changes` text NOT NULL,
	`status` text DEFAULT 'prepared' NOT NULL,
	`accepted_on` text,
	`reference` text,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tej_files_period_idx` ON `tej_files` (`period`);--> statement-breakpoint
ALTER TABLE `suppliers` ADD `withholding_code` text;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `tax_category` text;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `cin` text;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `birth_date` text;--> statement-breakpoint
ALTER TABLE `payments` ADD `withholding_code` text;--> statement-breakpoint
INSERT OR IGNORE INTO `role_permissions` (`role_id`, `permission`) SELECT `id`, 'core.radar.view' FROM `roles` WHERE `name` IN ('Gérant', 'Comptable');--> statement-breakpoint
INSERT OR IGNORE INTO `role_permissions` (`role_id`, `permission`) SELECT `id`, 'core.radar.manage' FROM `roles` WHERE `name` = 'Gérant';
