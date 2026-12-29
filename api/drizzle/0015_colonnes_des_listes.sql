CREATE TABLE `user_table_layouts` (
	`user_id` integer NOT NULL,
	`table_id` text NOT NULL,
	`layout` text NOT NULL,
	PRIMARY KEY(`user_id`, `table_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
