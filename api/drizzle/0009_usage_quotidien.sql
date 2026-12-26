CREATE TABLE `payment_refunds` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payment_id` integer NOT NULL,
	`refund_id` integer NOT NULL,
	`amount` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`refund_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `payment_refunds_payment_idx` ON `payment_refunds` (`payment_id`);--> statement-breakpoint
CREATE INDEX `payment_refunds_refund_idx` ON `payment_refunds` (`refund_id`);--> statement-breakpoint
ALTER TABLE `sales_documents` ADD `closed_at` integer;--> statement-breakpoint
ALTER TABLE `sales_documents` ADD `close_reason` text;--> statement-breakpoint
ALTER TABLE `purchase_documents` ADD `closed_at` integer;--> statement-breakpoint
ALTER TABLE `purchase_documents` ADD `close_reason` text;--> statement-breakpoint
ALTER TABLE `purchase_documents` ADD `price_changes` text;