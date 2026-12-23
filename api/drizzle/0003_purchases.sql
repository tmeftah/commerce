CREATE TABLE `stock_costs` (
	`variant_id` integer PRIMARY KEY NOT NULL,
	`avg_cost` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `purchase_document_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`document_id` integer NOT NULL,
	`position` integer NOT NULL,
	`source_line_id` integer,
	`product_id` integer,
	`variant_id` integer,
	`sku` text,
	`supplier_sku` text,
	`description` text NOT NULL,
	`unit` text,
	`quantity` integer NOT NULL,
	`unit_price` integer NOT NULL,
	`discount_bp` integer DEFAULT 0 NOT NULL,
	`tax_bp` integer DEFAULT 0 NOT NULL,
	`fodec` integer DEFAULT false NOT NULL,
	`gross` integer DEFAULT 0 NOT NULL,
	`discount` integer DEFAULT 0 NOT NULL,
	`net` integer DEFAULT 0 NOT NULL,
	`fodec_amount` integer DEFAULT 0 NOT NULL,
	`tax` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `purchase_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_line_id`) REFERENCES `purchase_document_lines`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `purchase_lines_document_idx` ON `purchase_document_lines` (`document_id`);--> statement-breakpoint
CREATE INDEX `purchase_lines_variant_idx` ON `purchase_document_lines` (`variant_id`);--> statement-breakpoint
CREATE INDEX `purchase_lines_source_idx` ON `purchase_document_lines` (`source_line_id`);--> statement-breakpoint
CREATE TABLE `purchase_document_links` (
	`source_id` integer NOT NULL,
	`target_id` integer NOT NULL,
	PRIMARY KEY(`source_id`, `target_id`),
	FOREIGN KEY (`source_id`) REFERENCES `purchase_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_id`) REFERENCES `purchase_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `purchase_links_target_idx` ON `purchase_document_links` (`target_id`);--> statement-breakpoint
CREATE TABLE `purchase_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`number` text,
	`supplier_id` integer NOT NULL,
	`supplier_snapshot` text,
	`date` text NOT NULL,
	`due_date` text,
	`supplier_reference` text,
	`notes` text,
	`internal_notes` text,
	`gross` integer DEFAULT 0 NOT NULL,
	`discount` integer DEFAULT 0 NOT NULL,
	`net` integer DEFAULT 0 NOT NULL,
	`fodec` integer DEFAULT 0 NOT NULL,
	`tax` integer DEFAULT 0 NOT NULL,
	`stamp` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`tax_groups` text DEFAULT '[]' NOT NULL,
	`ext` text DEFAULT '{}' NOT NULL,
	`created_by` integer,
	`validated_by` integer,
	`validated_at` integer,
	`cancelled_at` integer,
	`cancel_reason` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`validated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_documents_number_uq` ON `purchase_documents` (`type`,`number`);--> statement-breakpoint
CREATE INDEX `purchase_documents_supplier_idx` ON `purchase_documents` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `purchase_documents_type_date_idx` ON `purchase_documents` (`type`,`date`);