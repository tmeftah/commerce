ALTER TABLE `sales_documents` ADD `corrected_at` integer;--> statement-breakpoint
ALTER TABLE `sales_documents` ADD `corrected_by` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `sales_documents` ADD `correct_reason` text;