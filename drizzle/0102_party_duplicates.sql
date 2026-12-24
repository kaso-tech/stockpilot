CREATE TABLE `partyDuplicateDismissals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`kind` enum('customer','supplier') NOT NULL,
	`groupKey` varchar(255) NOT NULL,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `partyDuplicateDismissals_id` PRIMARY KEY(`id`),
	CONSTRAINT `party_duplicate_dismissals_unique` UNIQUE(`companyId`,`kind`,`groupKey`)
);
--> statement-breakpoint
ALTER TABLE `suppliers` DROP INDEX `suppliers_name_unique`;--> statement-breakpoint
ALTER TABLE `suppliers` ADD CONSTRAINT `suppliers_company_name_unique` UNIQUE(`companyId`,`name`);