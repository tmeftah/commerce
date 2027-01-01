CREATE TABLE `ledger_tax` (
	`year` text PRIMARY KEY NOT NULL,
	`input` text NOT NULL,
	`before` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
