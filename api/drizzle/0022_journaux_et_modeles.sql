CREATE TABLE `ledger_models` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`monthly` integer DEFAULT false NOT NULL,
	`journal` text NOT NULL,
	`label` text NOT NULL,
	`lines` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `ledger_entries` ADD `model_id` integer REFERENCES ledger_models(id) ON DELETE set null;