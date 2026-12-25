CREATE TABLE `userNotificationReads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`userId` int NOT NULL,
	`notificationKey` varchar(180) NOT NULL,
	`readAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `userNotificationReads_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_notification_reads_user_key_unique` UNIQUE(`userId`,`notificationKey`)
);
--> statement-breakpoint
CREATE INDEX `user_notification_reads_user_read_idx` ON `userNotificationReads` (`userId`,`readAt`);