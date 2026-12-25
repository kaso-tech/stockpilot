CREATE TABLE `loyaltyLedger` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`saleId` int,
	`kind` enum('earn','reverse_earn','redeem','refund_redeem','adjust') NOT NULL,
	`points` int NOT NULL,
	`balanceAfter` int NOT NULL,
	`note` varchar(300),
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `loyaltyLedger_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `promotions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`kind` enum('percent','amount','bundle') NOT NULL,
	`value` int NOT NULL DEFAULT 0,
	`minQuantity` decimal(14,3) NOT NULL DEFAULT 0,
	`buyQuantity` int,
	`freeQuantity` int,
	`scope` enum('all','category','products') NOT NULL DEFAULT 'products',
	`category` varchar(100),
	`productIdsJson` text,
	`channel` enum('all','pos','invoice') NOT NULL DEFAULT 'all',
	`customerType` enum('all','ordinary','wholesale') NOT NULL DEFAULT 'all',
	`startDate` varchar(10) NOT NULL,
	`endDate` varchar(10),
	`active` boolean NOT NULL DEFAULT true,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `promotions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `customers` ADD `loyaltyPoints` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `promotionId` int;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `promotionLabel` varchar(160);--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `promotionsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `loyaltyEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `loyaltyEarnPerCents` int DEFAULT 100000 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `loyaltyPointValueCents` int DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `loyaltyMinRedeemPoints` int DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `loyaltyPointsRedeemed` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `loyaltyDiscountCents` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `loyalty_ledger_company_customer_idx` ON `loyaltyLedger` (`companyId`,`customerId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `loyalty_ledger_sale_idx` ON `loyaltyLedger` (`saleId`);--> statement-breakpoint
CREATE INDEX `promotions_company_dates_idx` ON `promotions` (`companyId`,`active`,`startDate`);