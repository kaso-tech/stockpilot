CREATE TABLE `stockLotWriteOffs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`warehouseId` int NOT NULL,
	`productId` int NOT NULL,
	`lotNumber` varchar(80) NOT NULL,
	`expiryDate` varchar(10),
	`quantity` int NOT NULL,
	`unitCostCents` int NOT NULL DEFAULT 0,
	`valueCents` int NOT NULL DEFAULT 0,
	`reason` enum('expired','damaged','other') NOT NULL,
	`note` varchar(255),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `stockLotWriteOffs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `productCategories` ADD `expiryAlertDays` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `expiryAlertDays` int DEFAULT 30 NOT NULL;--> statement-breakpoint
CREATE INDEX `stock_lot_write_offs_company_created_idx` ON `stockLotWriteOffs` (`companyId`,`createdAt`);