CREATE TABLE `supplierBillPayments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`billId` int NOT NULL,
	`operationId` varchar(80) NOT NULL,
	`amountCents` int NOT NULL,
	`method` enum('cash','mobile_money','bank_transfer','card') NOT NULL DEFAULT 'cash',
	`paidAt` timestamp NOT NULL,
	`note` varchar(300),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `supplierBillPayments_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_bill_payments_company_operation_unique` UNIQUE(`companyId`,`operationId`)
);
--> statement-breakpoint
CREATE TABLE `supplierBills` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`warehouseId` int,
	`supplierId` int NOT NULL,
	`purchaseOrderId` int,
	`reference` varchar(80),
	`label` varchar(200) NOT NULL,
	`amountCents` int NOT NULL,
	`paidCents` int NOT NULL DEFAULT 0,
	`issuedAt` timestamp NOT NULL,
	`dueAt` timestamp NOT NULL,
	`status` enum('open','paid','cancelled') NOT NULL DEFAULT 'open',
	`note` varchar(500),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `supplierBills_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_bills_purchase_order_unique` UNIQUE(`purchaseOrderId`)
);
--> statement-breakpoint
ALTER TABLE `suppliers` ADD `paymentTermsDays` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `supplier_bill_payments_bill_idx` ON `supplierBillPayments` (`billId`);--> statement-breakpoint
CREATE INDEX `supplier_bill_payments_company_paid_idx` ON `supplierBillPayments` (`companyId`,`paidAt`);--> statement-breakpoint
CREATE INDEX `supplier_bills_company_status_due_idx` ON `supplierBills` (`companyId`,`status`,`dueAt`);--> statement-breakpoint
CREATE INDEX `supplier_bills_company_supplier_idx` ON `supplierBills` (`companyId`,`supplierId`);