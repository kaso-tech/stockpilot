CREATE TABLE `customerPayments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`warehouseId` int,
	`amountCents` int NOT NULL,
	`method` enum('cash','card','mobile_money','bank_transfer') NOT NULL,
	`allocations` json NOT NULL,
	`operationId` varchar(80) NOT NULL,
	`note` varchar(300),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `customerPayments_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_payments_company_operation_unique` UNIQUE(`companyId`,`operationId`)
);
--> statement-breakpoint
CREATE TABLE `customerPrices` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`productId` int NOT NULL,
	`priceCents` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `customerPrices_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_prices_customer_product_unique` UNIQUE(`companyId`,`customerId`,`productId`)
);
--> statement-breakpoint
ALTER TABLE `customers` ADD `creditLimitCents` int;--> statement-breakpoint
ALTER TABLE `customers` ADD `paymentTermDays` int;--> statement-breakpoint
ALTER TABLE `customers` ADD `creditBlocked` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `salePayments` ADD `customerPaymentId` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `customerCreditEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `defaultPaymentTermDays` int DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `blockCreditWhenOverdue` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `dueDate` varchar(10);--> statement-breakpoint
CREATE INDEX `customer_payments_company_customer_idx` ON `customerPayments` (`companyId`,`customerId`);--> statement-breakpoint
CREATE INDEX `customer_prices_company_product_idx` ON `customerPrices` (`companyId`,`productId`);