CREATE TABLE `user_list_filters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`list_id` text NOT NULL,
	`name` text NOT NULL,
	`params` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_list_filters_name` ON `user_list_filters` (`user_id`,`list_id`,`name`);