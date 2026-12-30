CREATE TABLE `staffContracts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`beneficiaryType` enum('user','agent') NOT NULL,
	`beneficiaryId` int NOT NULL,
	`contractType` varchar(12) NOT NULL,
	`startDate` varchar(10) NOT NULL,
	`endDate` varchar(10),
	`trialEndDate` varchar(10),
	`noticeDays` int NOT NULL DEFAULT 0,
	`indemnityMode` varchar(24) NOT NULL DEFAULT 'none',
	`indemnityValue` int NOT NULL DEFAULT 0,
	`allowanceLimit` varchar(10) NOT NULL DEFAULT 'none',
	`allowanceDays` int,
	`status` varchar(10) NOT NULL DEFAULT 'active',
	`endKind` varchar(12),
	`noticeGivenOn` varchar(10),
	`endedOn` varchar(10),
	`endReason` varchar(300),
	`indemnityDueCents` int NOT NULL DEFAULT 0,
	`indemnityScheduleId` int,
	`renewedFromId` int,
	`note` varchar(500),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `staffContracts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `staffContractsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `staffContractAlertDays` int DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `staffContractNoticeDays` int DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `staffContractIndemnityMode` varchar(24) DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `staffContractIndemnityValue` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `staff_contracts_member_idx` ON `staffContracts` (`companyId`,`beneficiaryType`,`beneficiaryId`);--> statement-breakpoint
CREATE INDEX `staff_contracts_company_status_idx` ON `staffContracts` (`companyId`,`status`);--> statement-breakpoint
-- Offres : listes de modules alignées sur le catalogue (avoirs, pointage et contrats manquaient).
UPDATE `subscriptionPlans` SET `modulesJson` = '["service","variants","credit","vouchers"]' WHERE `code` = 'gratuit';--> statement-breakpoint
UPDATE `subscriptionPlans` SET `modulesJson` = '["service","variants","credit","vouchers","lot","serial","reminders","attendance","contracts"]' WHERE `code` = 'essentiel';--> statement-breakpoint
UPDATE `subscriptionPlans` SET `modulesJson` = '["service","variants","credit","vouchers","lot","serial","reminders","attendance","contracts","orders","portal","promotions","loyalty"]' WHERE `code` = 'pro';--> statement-breakpoint
UPDATE `subscriptionPlans` SET `modulesJson` = NULL WHERE `code` = 'entreprise';--> statement-breakpoint
UPDATE `subscriptionPlans` SET `modulesJson` = '["service","variants","credit","vouchers","lot","serial","reminders","attendance","contracts","orders","portal","promotions","loyalty","regulated"]' WHERE `code` = 'pharmacie';
