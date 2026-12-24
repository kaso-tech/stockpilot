CREATE TABLE `productPackagings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`productId` int NOT NULL,
	`name` varchar(60) NOT NULL,
	`unitsPerPackage` int NOT NULL,
	`barcode` varchar(80),
	`retailPriceCents` int,
	`wholesalePriceCents` int,
	`purchasePriceCents` int,
	`sellable` boolean NOT NULL DEFAULT true,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `productPackagings_id` PRIMARY KEY(`id`),
	CONSTRAINT `product_packagings_company_barcode_unique` UNIQUE(`companyId`,`barcode`)
);
--> statement-breakpoint
ALTER TABLE `products` ADD `barcode` varchar(80);--> statement-breakpoint
ALTER TABLE `purchaseOrderItems` ADD `packagingName` varchar(60);--> statement-breakpoint
ALTER TABLE `purchaseOrderItems` ADD `unitsPerPackage` int;--> statement-breakpoint
ALTER TABLE `purchaseOrderItems` ADD `packagePriceCents` int;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `packagingId` int;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `packagingName` varchar(60);--> statement-breakpoint
ALTER TABLE `saleItems` ADD `unitsPerPackage` int;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `packagePriceCents` int;--> statement-breakpoint
ALTER TABLE `products` ADD CONSTRAINT `products_company_barcode_unique` UNIQUE(`companyId`,`barcode`);--> statement-breakpoint
CREATE INDEX `product_packagings_product_idx` ON `productPackagings` (`companyId`,`productId`);