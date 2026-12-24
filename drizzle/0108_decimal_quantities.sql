ALTER TABLE `inventoryItems` MODIFY COLUMN `expectedQuantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `inventoryItems` MODIFY COLUMN `countedQuantity` decimal(14,3);--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `quantity` decimal(14,3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `products` MODIFY COLUMN `minimumQuantity` decimal(14,3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `purchaseOrderItems` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `purchaseOrderItems` MODIFY COLUMN `receivedQuantity` decimal(14,3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleItems` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `saleItems` MODIFY COLUMN `returnedQuantity` decimal(14,3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleReturnItems` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockAlerts` MODIFY COLUMN `threshold` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockAlerts` MODIFY COLUMN `observedQuantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockLotWriteOffs` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockLots` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockMovements` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockMovements` MODIFY COLUMN `previousQuantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockMovements` MODIFY COLUMN `resultingQuantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `stockTransferItems` MODIFY COLUMN `quantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouseReorderThresholds` MODIFY COLUMN `threshold` decimal(14,3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouseStockAlerts` MODIFY COLUMN `threshold` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouseStockAlerts` MODIFY COLUMN `observedQuantity` decimal(14,3) NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouseStocks` MODIFY COLUMN `quantity` decimal(14,3) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `decimalQuantities` boolean DEFAULT false NOT NULL;