CREATE TABLE `payrollLines` (
	`id` int AUTO_INCREMENT NOT NULL,
	`runId` int NOT NULL,
	`companyId` int NOT NULL,
	`beneficiaryType` enum('user','agent') NOT NULL,
	`beneficiaryId` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`fixedCents` int NOT NULL DEFAULT 0,
	`commissionCents` int NOT NULL DEFAULT 0,
	`allowanceCents` int NOT NULL DEFAULT 0,
	`bonusCents` int NOT NULL DEFAULT 0,
	`deductionCents` int NOT NULL DEFAULT 0,
	`note` varchar(300),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `payrollLines_id` PRIMARY KEY(`id`),
	CONSTRAINT `payroll_lines_run_beneficiary_unique` UNIQUE(`runId`,`beneficiaryType`,`beneficiaryId`)
);
--> statement-breakpoint
CREATE TABLE `payrollRuns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`periodLabel` varchar(7) NOT NULL,
	`status` enum('draft','validated') NOT NULL DEFAULT 'draft',
	`validatedAt` timestamp,
	`validatedByUserId` int,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `payrollRuns_id` PRIMARY KEY(`id`),
	CONSTRAINT `payroll_runs_company_period_unique` UNIQUE(`companyId`,`periodLabel`)
);
--> statement-breakpoint
ALTER TABLE `remunerationProfiles` ADD `dailyAllowanceCents` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `remunerationProfiles` ADD `allowanceWeekdays` int DEFAULT 6 NOT NULL;--> statement-breakpoint
ALTER TABLE `remunerationProfiles` ADD `allowancePayout` enum('daily','monthly') DEFAULT 'daily' NOT NULL;--> statement-breakpoint
CREATE INDEX `payroll_lines_company_idx` ON `payrollLines` (`companyId`);