ALTER TABLE `price_lists` ADD `floor_at_cost` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `price_lists` ADD `floor_margin_bp` integer DEFAULT 0 NOT NULL;