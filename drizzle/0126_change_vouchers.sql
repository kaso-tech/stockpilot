CREATE TABLE `changeVoucherUses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`voucherId` int NOT NULL,
	`saleId` int NOT NULL,
	`salePaymentId` int,
	`amountCents` int NOT NULL,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `changeVoucherUses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `changeVouchers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`code` varchar(20) NOT NULL,
	`source` enum('change','return','manual') NOT NULL,
	`initialCents` int NOT NULL,
	`balanceCents` int NOT NULL,
	`status` enum('active','used','cancelled') NOT NULL DEFAULT 'active',
	`customerId` int,
	`warehouseId` int,
	`saleId` int,
	`saleReturnId` int,
	`expiresAt` timestamp,
	`note` varchar(300),
	`issuedByUserId` int NOT NULL,
	`cancelledAt` timestamp,
	`cancelledByUserId` int,
	`cancelReason` varchar(300),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `changeVouchers_id` PRIMARY KEY(`id`),
	CONSTRAINT `change_vouchers_company_code_unique` UNIQUE(`companyId`,`code`)
);
--> statement-breakpoint
ALTER TABLE `salePayments` MODIFY COLUMN `method` enum('cash','card','mobile_money','bank_transfer','credit','voucher') NOT NULL;--> statement-breakpoint
ALTER TABLE `saleReturns` MODIFY COLUMN `method` enum('cash','card','mobile_money','bank_transfer','credit','voucher') NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` MODIFY COLUMN `paymentMethod` enum('cash','card','mobile_money','bank_transfer','credit','voucher') NOT NULL DEFAULT 'cash';--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `changeVouchersEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `changeVoucherCustomerMode` enum('anonymous','optional','required') DEFAULT 'optional' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `changeVoucherExpiryDays` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `changeVoucherOnReturns` boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX `change_voucher_uses_voucher_idx` ON `changeVoucherUses` (`voucherId`);--> statement-breakpoint
CREATE INDEX `change_voucher_uses_sale_idx` ON `changeVoucherUses` (`saleId`);--> statement-breakpoint
CREATE INDEX `change_vouchers_company_status_idx` ON `changeVouchers` (`companyId`,`status`);--> statement-breakpoint
CREATE INDEX `change_vouchers_sale_idx` ON `changeVouchers` (`saleId`);--> statement-breakpoint
CREATE INDEX `change_vouchers_customer_idx` ON `changeVouchers` (`customerId`);