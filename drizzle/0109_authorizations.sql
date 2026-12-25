CREATE TABLE `authorizations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`holder` enum('company','customer') NOT NULL,
	`customerId` int,
	`type` varchar(80) NOT NULL,
	`number` varchar(120) NOT NULL,
	`issuer` varchar(160),
	`validUntil` varchar(10),
	`notes` varchar(500),
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `authorizations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `products` ADD `authorizationType` varchar(80);--> statement-breakpoint
ALTER TABLE `sales` ADD `authorizationsJson` text;--> statement-breakpoint
CREATE INDEX `authorizations_company_holder_idx` ON `authorizations` (`companyId`,`holder`,`customerId`);