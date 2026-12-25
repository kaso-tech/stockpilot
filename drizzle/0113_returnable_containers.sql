CREATE TABLE `containerMovements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`containerId` int NOT NULL,
	`warehouseId` int,
	`partyType` enum('customer','counter','supplier','internal') NOT NULL,
	`customerId` int,
	`supplierId` int,
	`kind` enum('sale','sale_return','purchase','customer_return','supplier_return','deposit','loss','adjustment','opening') NOT NULL,
	`balanceDelta` int NOT NULL DEFAULT 0,
	`emptyStockDelta` int NOT NULL DEFAULT 0,
	`depositCents` int NOT NULL DEFAULT 0,
	`retainedCents` int NOT NULL DEFAULT 0,
	`method` enum('cash','mobile_money','bank_transfer','card'),
	`saleId` int,
	`purchaseOrderId` int,
	`saleReturnId` int,
	`operationId` varchar(80),
	`note` varchar(300),
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `containerMovements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `returnableContainers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`depositCents` int NOT NULL DEFAULT 0,
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `returnableContainers_id` PRIMARY KEY(`id`),
	CONSTRAINT `returnable_containers_company_name_unique` UNIQUE(`companyId`,`name`)
);
--> statement-breakpoint
ALTER TABLE `products` ADD `containerId` int;--> statement-breakpoint
ALTER TABLE `products` ADD `containerQuantity` int DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `returnableContainersEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `container_movements_company_container_idx` ON `containerMovements` (`companyId`,`containerId`);--> statement-breakpoint
CREATE INDEX `container_movements_company_customer_idx` ON `containerMovements` (`companyId`,`customerId`);--> statement-breakpoint
CREATE INDEX `container_movements_company_supplier_idx` ON `containerMovements` (`companyId`,`supplierId`);--> statement-breakpoint
CREATE INDEX `container_movements_company_sale_idx` ON `containerMovements` (`companyId`,`saleId`);--> statement-breakpoint
CREATE INDEX `container_movements_company_created_idx` ON `containerMovements` (`companyId`,`createdAt`);