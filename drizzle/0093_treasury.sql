CREATE TABLE `treasurySettings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`openingDate` timestamp NOT NULL,
	`openingCashCents` int NOT NULL DEFAULT 0,
	`openingMobileCents` int NOT NULL DEFAULT 0,
	`openingBankCents` int NOT NULL DEFAULT 0,
	`lowBalanceAlertCents` int NOT NULL DEFAULT 0,
	`updatedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `treasurySettings_id` PRIMARY KEY(`id`),
	CONSTRAINT `treasury_settings_company_unique` UNIQUE(`companyId`)
);
