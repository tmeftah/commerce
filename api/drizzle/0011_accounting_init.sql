CREATE TABLE `tax_declarations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`period` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`inputs` text NOT NULL,
	`snapshot` text,
	`filed_on` text,
	`reference` text,
	`filed_by` integer,
	`previous_closed_until` text,
	`reopened` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`filed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tax_declarations_period_unique` ON `tax_declarations` (`period`);
--> statement-breakpoint
INSERT OR IGNORE INTO `role_permissions` (`role_id`, `permission`) SELECT `id`, 'accounting.*' FROM `roles` WHERE `name` IN ('Gérant', 'Comptable');
