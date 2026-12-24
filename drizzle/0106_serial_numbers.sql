CREATE TABLE `productSerialEvents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`serialId` int NOT NULL,
	`type` enum('received','sold','returned','transfer_out','transfer_in','removed','corrected') NOT NULL,
	`warehouseId` int,
	`saleId` int,
	`transferId` int,
	`detail` varchar(255),
	`userId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `productSerialEvents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `productSerials` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`productId` int NOT NULL,
	`serialNumber` varchar(100) NOT NULL,
	`status` enum('in_stock','in_transit','sold','removed') NOT NULL DEFAULT 'in_stock',
	`warehouseId` int,
	`unitCostCents` int NOT NULL DEFAULT 0,
	`supplierId` int,
	`receivedAt` timestamp NOT NULL DEFAULT (now()),
	`saleId` int,
	`saleItemId` int,
	`customerId` int,
	`soldAt` timestamp,
	`warrantyEndsAt` varchar(10),
	`transferId` int,
	`note` varchar(255),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `productSerials_id` PRIMARY KEY(`id`),
	CONSTRAINT `product_serials_company_product_serial_idx` UNIQUE(`companyId`,`productId`,`serialNumber`)
);
--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `productType` enum('standard','lot','service','serial') NOT NULL DEFAULT 'standard';--> statement-breakpoint
ALTER TABLE `products` ADD `warrantyMonths` int;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `serialsJson` text;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `warrantyEndsAt` varchar(10);--> statement-breakpoint
ALTER TABLE `stockTransferItems` ADD `serialsJson` text;--> statement-breakpoint
CREATE INDEX `product_serial_events_serial_idx` ON `productSerialEvents` (`serialId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `product_serials_company_serial_idx` ON `productSerials` (`companyId`,`serialNumber`);--> statement-breakpoint
CREATE INDEX `product_serials_stock_idx` ON `productSerials` (`companyId`,`productId`,`warehouseId`,`status`);--> statement-breakpoint
CREATE INDEX `product_serials_sale_item_idx` ON `productSerials` (`saleItemId`);