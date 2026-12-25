CREATE TABLE `productionRunItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`runId` int NOT NULL,
	`productId` int NOT NULL,
	`productName` varchar(200) NOT NULL,
	`unit` varchar(30) NOT NULL,
	`quantity` decimal(14,3) NOT NULL,
	`unitCostCents` int NOT NULL DEFAULT 0,
	`totalCostCents` int NOT NULL DEFAULT 0,
	`lots` json,
	CONSTRAINT `productionRunItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `productionRuns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`number` varchar(40) NOT NULL,
	`recipeId` int,
	`productId` int NOT NULL,
	`productName` varchar(200) NOT NULL,
	`warehouseId` int NOT NULL,
	`plannedQuantity` decimal(14,3) NOT NULL,
	`producedQuantity` decimal(14,3) NOT NULL,
	`componentsCostCents` int NOT NULL DEFAULT 0,
	`extraCostCents` int NOT NULL DEFAULT 0,
	`unitCostCents` int NOT NULL DEFAULT 0,
	`lotNumber` varchar(80),
	`expiryDate` varchar(10),
	`note` varchar(300),
	`status` enum('done','cancelled') NOT NULL DEFAULT 'done',
	`operationId` varchar(80) NOT NULL,
	`createdByUserId` int NOT NULL,
	`cancelledByUserId` int,
	`cancelledAt` timestamp,
	`cancelReason` varchar(300),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `productionRuns_id` PRIMARY KEY(`id`),
	CONSTRAINT `production_runs_company_operation_unique` UNIQUE(`companyId`,`operationId`),
	CONSTRAINT `production_runs_company_number_unique` UNIQUE(`companyId`,`number`)
);
--> statement-breakpoint
CREATE TABLE `recipeItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`recipeId` int NOT NULL,
	`productId` int NOT NULL,
	`quantity` decimal(14,3) NOT NULL,
	`position` int NOT NULL DEFAULT 0,
	CONSTRAINT `recipeItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`productId` int NOT NULL,
	`yieldQuantity` decimal(14,3) NOT NULL,
	`extraCostCents` int NOT NULL DEFAULT 0,
	`note` varchar(300),
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recipes_id` PRIMARY KEY(`id`),
	CONSTRAINT `recipes_company_product_unique` UNIQUE(`companyId`,`productId`)
);
--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `productionEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `production_run_items_company_run_idx` ON `productionRunItems` (`companyId`,`runId`);--> statement-breakpoint
CREATE INDEX `production_runs_company_product_idx` ON `productionRuns` (`companyId`,`productId`);--> statement-breakpoint
CREATE INDEX `production_runs_company_created_idx` ON `productionRuns` (`companyId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `recipe_items_company_recipe_idx` ON `recipeItems` (`companyId`,`recipeId`);--> statement-breakpoint
CREATE INDEX `recipe_items_company_product_idx` ON `recipeItems` (`companyId`,`productId`);