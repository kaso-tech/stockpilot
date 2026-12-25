CREATE TABLE `customerPortalLinks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`tokenHash` varchar(64) NOT NULL,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`revokedAt` timestamp,
	`lastSeenAt` timestamp,
	`viewCount` int NOT NULL DEFAULT 0,
	CONSTRAINT `customerPortalLinks_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_portal_links_token_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `customerPortalRequests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`linkId` int NOT NULL,
	`items` json NOT NULL,
	`note` varchar(1000),
	`totalCents` int NOT NULL,
	`status` enum('new','accepted','declined') NOT NULL DEFAULT 'new',
	`customerOrderId` int,
	`declineReason` varchar(300),
	`handledByUserId` int,
	`handledAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `customerPortalRequests_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `customerPortalEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `customer_portal_links_customer_idx` ON `customerPortalLinks` (`companyId`,`customerId`);--> statement-breakpoint
CREATE INDEX `customer_portal_requests_status_idx` ON `customerPortalRequests` (`companyId`,`status`,`createdAt`);