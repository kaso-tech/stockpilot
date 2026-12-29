ALTER TABLE `saleSettings` ADD `installmentsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `installmentFeeMode` varchar(8) DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `installmentFeeValue` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `installmentFeeCents` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `installmentPlans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`saleId` int NOT NULL,
	`customerId` int NOT NULL,
	`mode` varchar(10) NOT NULL,
	`frequency` varchar(10),
	`financedCents` int NOT NULL,
	`feeCents` int NOT NULL DEFAULT 0,
	`finalDueDate` varchar(10),
	`status` varchar(10) NOT NULL DEFAULT 'active',
	`note` varchar(300),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `installmentPlans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `installmentDueItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`planId` int NOT NULL,
	`dueDate` varchar(10) NOT NULL,
	`amountCents` int NOT NULL,
	CONSTRAINT `installmentDueItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `installment_plans_company_status_idx` ON `installmentPlans` (`companyId`,`status`);--> statement-breakpoint
CREATE INDEX `installment_plans_sale_idx` ON `installmentPlans` (`saleId`);--> statement-breakpoint
CREATE INDEX `installment_due_items_plan_idx` ON `installmentDueItems` (`planId`);