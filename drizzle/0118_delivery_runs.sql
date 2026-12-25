CREATE TABLE `deliveryRunStops` (
	`id` int AUTO_INCREMENT NOT NULL,
	`runId` int NOT NULL,
	`saleId` int NOT NULL,
	`position` int NOT NULL DEFAULT 0,
	`status` enum('pending','delivered','failed') NOT NULL DEFAULT 'pending',
	`failureReason` varchar(300),
	`receiverName` varchar(160),
	`note` varchar(300),
	`completedAt` timestamp,
	`completedByUserId` int,
	CONSTRAINT `deliveryRunStops_id` PRIMARY KEY(`id`),
	CONSTRAINT `delivery_run_stops_run_sale_unique` UNIQUE(`runId`,`saleId`)
);
--> statement-breakpoint
CREATE TABLE `deliveryRuns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`runNumber` varchar(40) NOT NULL,
	`warehouseId` int NOT NULL,
	`runDate` varchar(10) NOT NULL,
	`driverAgentId` int,
	`driverName` varchar(160) NOT NULL,
	`vehicle` varchar(80),
	`note` text,
	`status` enum('planned','in_progress','returned','cancelled') NOT NULL DEFAULT 'planned',
	`departedAt` timestamp,
	`returnedAt` timestamp,
	`expectedCashCents` int,
	`handedCashCents` int,
	`cashDifferenceCents` int,
	`returnNote` varchar(500),
	`returnedByUserId` int,
	`operationId` varchar(80) NOT NULL,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `deliveryRuns_id` PRIMARY KEY(`id`),
	CONSTRAINT `delivery_runs_company_operation_unique` UNIQUE(`companyId`,`operationId`),
	CONSTRAINT `delivery_runs_company_number_unique` UNIQUE(`companyId`,`runNumber`)
);
--> statement-breakpoint
ALTER TABLE `salePayments` ADD `deliveryRunId` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `deliveryRunsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `delivery_run_stops_sale_idx` ON `deliveryRunStops` (`saleId`);--> statement-breakpoint
CREATE INDEX `delivery_runs_company_date_idx` ON `deliveryRuns` (`companyId`,`runDate`);--> statement-breakpoint
CREATE INDEX `sale_payments_delivery_run_idx` ON `salePayments` (`deliveryRunId`);