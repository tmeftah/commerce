CREATE TABLE `help_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`place` text,
	`shared` integer DEFAULT false NOT NULL,
	`remind_on` text,
	`remind_day` text,
	`repeat` text DEFAULT 'none' NOT NULL,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `help_notes_place_idx` ON `help_notes` (`place`);--> statement-breakpoint
CREATE INDEX `help_notes_remind_idx` ON `help_notes` (`remind_on`);--> statement-breakpoint
CREATE TABLE `help_questions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`text` text NOT NULL,
	`times` integer DEFAULT 1 NOT NULL,
	`asked_by` integer,
	`last_at` integer NOT NULL,
	FOREIGN KEY (`asked_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `help_questions_key_unique` ON `help_questions` (`key`);