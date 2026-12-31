CREATE TABLE `ledger_accounts` (
	`code` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`is_custom` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ledger_assets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`label` text NOT NULL,
	`account` text NOT NULL,
	`start_date` text NOT NULL,
	`cost` integer NOT NULL,
	`rate_bp` integer NOT NULL,
	`opening_depreciation` integer DEFAULT 0 NOT NULL,
	`disposed_on` text,
	`sale_price` integer,
	`entry_id` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account`) REFERENCES `ledger_accounts`(`code`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`entry_id`) REFERENCES `ledger_entries`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ledger_bank_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account` text NOT NULL,
	`date` text NOT NULL,
	`label` text NOT NULL,
	`amount` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`ignored` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account`) REFERENCES `ledger_accounts`(`code`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_bank_lines_uq` ON `ledger_bank_lines` (`account`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `ledger_bank_lines_date_idx` ON `ledger_bank_lines` (`date`);--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`journal` text NOT NULL,
	`date` text NOT NULL,
	`label` text NOT NULL,
	`piece` text,
	`number` text,
	`source_key` text,
	`url` text,
	`hash` text,
	`facts` text,
	`review` text,
	`operation` text,
	`inputs` text,
	`bank_line_id` integer,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`bank_line_id`) REFERENCES `ledger_bank_lines`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_entries_source_uq` ON `ledger_entries` (`source_key`);--> statement-breakpoint
CREATE INDEX `ledger_entries_date_idx` ON `ledger_entries` (`date`);--> statement-breakpoint
CREATE INDEX `ledger_entries_bank_idx` ON `ledger_entries` (`bank_line_id`);--> statement-breakpoint
CREATE TABLE `ledger_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entry_id` integer NOT NULL,
	`position` integer NOT NULL,
	`account` text NOT NULL,
	`party_kind` text,
	`party_id` integer,
	`label` text,
	`debit` integer DEFAULT 0 NOT NULL,
	`credit` integer DEFAULT 0 NOT NULL,
	`letter` text,
	FOREIGN KEY (`entry_id`) REFERENCES `ledger_entries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account`) REFERENCES `ledger_accounts`(`code`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `ledger_lines_entry_idx` ON `ledger_lines` (`entry_id`);--> statement-breakpoint
CREATE INDEX `ledger_lines_account_idx` ON `ledger_lines` (`account`);--> statement-breakpoint
CREATE INDEX `ledger_lines_party_idx` ON `ledger_lines` (`party_kind`,`party_id`);--> statement-breakpoint
CREATE TABLE `ledger_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`account` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account`) REFERENCES `ledger_accounts`(`code`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_rules_uq` ON `ledger_rules` (`kind`,`key`);--> statement-breakpoint
CREATE TABLE `ledger_years` (
	`year` text PRIMARY KEY NOT NULL,
	`closed_at` integer NOT NULL,
	`closed_by` integer,
	`result` integer NOT NULL,
	FOREIGN KEY (`closed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
