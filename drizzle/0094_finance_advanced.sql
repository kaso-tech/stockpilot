CREATE TABLE `financeSettings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`advancedMode` boolean NOT NULL DEFAULT false,
	`approvalEnabled` boolean NOT NULL DEFAULT false,
	`approvalThresholdCents` int NOT NULL DEFAULT 0,
	`accountCodesJson` text,
	`updatedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `financeSettings_id` PRIMARY KEY(`id`),
	CONSTRAINT `finance_settings_company_unique` UNIQUE(`companyId`)
);
--> statement-breakpoint
CREATE TABLE `paymentApprovals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`kind` enum('due','bill','payroll') NOT NULL,
	`targetId` int NOT NULL,
	`label` varchar(240) NOT NULL,
	`amountCents` int NOT NULL,
	`method` varchar(30),
	`paidAt` timestamp NOT NULL,
	`note` varchar(300),
	`status` enum('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
	`requestedByUserId` int NOT NULL,
	`decidedByUserId` int,
	`decidedAt` timestamp,
	`decisionNote` varchar(300),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `paymentApprovals_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `payment_approvals_company_status_idx` ON `paymentApprovals` (`companyId`,`status`);