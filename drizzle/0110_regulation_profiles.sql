CREATE TABLE `regulationProfiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`companyAuthorizationType` varchar(80),
	`companyAuthorizationScope` enum('none','sale','purchase','both') NOT NULL DEFAULT 'both',
	`companyAuthorizationMonths` int,
	`acceptedDocuments` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `regulationProfiles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `authorizations` ADD `issuedAt` varchar(10);--> statement-breakpoint
ALTER TABLE `authorizations` ADD `holderName` varchar(160);--> statement-breakpoint
ALTER TABLE `authorizations` ADD `details` json;--> statement-breakpoint
ALTER TABLE `products` ADD `regulationProfileId` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `regulatedProductsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `regulation_profiles_company_idx` ON `regulationProfiles` (`companyId`);--> statement-breakpoint
INSERT INTO `regulationProfiles` (`companyId`, `name`, `companyAuthorizationType`, `companyAuthorizationScope`, `companyAuthorizationMonths`, `acceptedDocuments`)
SELECT DISTINCT `companyId`, `authorizationType`, `authorizationType`, 'purchase', NULL, JSON_ARRAY(JSON_OBJECT('type', `authorizationType`, 'holder', 'person', 'fields', JSON_ARRAY('holderName')))
FROM `products` WHERE `authorizationType` IS NOT NULL AND `authorizationType` <> '';--> statement-breakpoint
UPDATE `products` p JOIN `regulationProfiles` r ON r.`companyId` = p.`companyId` AND r.`name` = p.`authorizationType` SET p.`regulationProfileId` = r.`id` WHERE p.`authorizationType` IS NOT NULL;--> statement-breakpoint
UPDATE `saleSettings` s SET s.`regulatedProductsEnabled` = true WHERE EXISTS (SELECT 1 FROM `regulationProfiles` r WHERE r.`companyId` = s.`companyId`);
