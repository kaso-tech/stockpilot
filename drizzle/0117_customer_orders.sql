CREATE TABLE `customerOrderItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orderId` int NOT NULL,
	`productId` int NOT NULL,
	`productName` varchar(200) NOT NULL,
	`unit` varchar(40),
	`quantity` decimal(14,3) NOT NULL,
	`unitPriceCents` int NOT NULL,
	`position` int NOT NULL DEFAULT 0,
	CONSTRAINT `customerOrderItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `customerOrders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`orderNumber` varchar(40) NOT NULL,
	`customerId` int NOT NULL,
	`warehouseId` int NOT NULL,
	`status` enum('open','closed','cancelled') NOT NULL DEFAULT 'open',
	`expectedDate` varchar(10),
	`deliveryAddress` text,
	`note` text,
	`totalCents` int NOT NULL DEFAULT 0,
	`operationId` varchar(80) NOT NULL,
	`createdByUserId` int NOT NULL,
	`closedReason` varchar(300),
	`closedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `customerOrders_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_orders_company_operation_unique` UNIQUE(`companyId`,`operationId`),
	CONSTRAINT `customer_orders_company_number_unique` UNIQUE(`companyId`,`orderNumber`)
);
--> statement-breakpoint
ALTER TABLE `saleItems` ADD `customerOrderItemId` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `customerOrdersEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `customerOrderId` int;--> statement-breakpoint
ALTER TABLE `sales` ADD `deliveryNoteNumber` varchar(40);--> statement-breakpoint
CREATE INDEX `customer_order_items_order_idx` ON `customerOrderItems` (`orderId`);--> statement-breakpoint
CREATE INDEX `customer_orders_company_status_idx` ON `customerOrders` (`companyId`,`status`);--> statement-breakpoint
CREATE INDEX `customer_orders_company_customer_idx` ON `customerOrders` (`companyId`,`customerId`);--> statement-breakpoint
CREATE INDEX `sale_items_order_item_idx` ON `saleItems` (`customerOrderItemId`);--> statement-breakpoint
CREATE INDEX `sales_customer_order_idx` ON `sales` (`customerOrderId`);