CREATE TABLE `payment_allocations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`module` text NOT NULL,
	`document_id` integer NOT NULL,
	`payment_id` integer,
	`credit_document_id` integer,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `payment_alloc_document_idx` ON `payment_allocations` (`module`,`document_id`);--> statement-breakpoint
CREATE INDEX `payment_alloc_payment_idx` ON `payment_allocations` (`payment_id`);--> statement-breakpoint
CREATE INDEX `payment_alloc_credit_idx` ON `payment_allocations` (`module`,`credit_document_id`);--> statement-breakpoint
CREATE TABLE `payment_deposits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`number` text NOT NULL,
	`date` text NOT NULL,
	`bank` text NOT NULL,
	`notes` text,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_deposits_number_unique` ON `payment_deposits` (`number`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`party_kind` text NOT NULL,
	`direction` text NOT NULL,
	`number` text NOT NULL,
	`status` text DEFAULT 'validated' NOT NULL,
	`customer_id` integer,
	`supplier_id` integer,
	`date` text NOT NULL,
	`method` text NOT NULL,
	`amount` integer NOT NULL,
	`withholding_base` integer DEFAULT 0 NOT NULL,
	`withholding_bp` integer DEFAULT 0 NOT NULL,
	`withholding` integer DEFAULT 0 NOT NULL,
	`withholding_ref` text,
	`instrument_number` text,
	`bank` text,
	`drawer` text,
	`due_date` text,
	`instrument_status` text DEFAULT 'paid' NOT NULL,
	`deposit_id` integer,
	`paid_at` text,
	`rejected_at` text,
	`reject_reason` text,
	`reference` text,
	`notes` text,
	`created_by` integer,
	`cancelled_at` integer,
	`cancel_reason` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`deposit_id`) REFERENCES `payment_deposits`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_number_uq` ON `payments` (`party_kind`,`direction`,`number`);--> statement-breakpoint
CREATE INDEX `payments_customer_idx` ON `payments` (`customer_id`);--> statement-breakpoint
CREATE INDEX `payments_supplier_idx` ON `payments` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `payments_date_idx` ON `payments` (`date`);--> statement-breakpoint
CREATE INDEX `payments_instrument_idx` ON `payments` (`instrument_status`,`due_date`);--> statement-breakpoint
INSERT OR IGNORE INTO `role_permissions` (`role_id`, `permission`) SELECT `id`, 'payments.*' FROM `roles` WHERE `name` = 'Gérant';
