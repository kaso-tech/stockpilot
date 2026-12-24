ALTER TABLE `productCategories` ADD `attributes` json;--> statement-breakpoint
ALTER TABLE `products` ADD `productType` enum('standard','lot','service') DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `attributes` json;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `lotsJson` text;--> statement-breakpoint
ALTER TABLE `saleItems` ADD `productDetails` varchar(500);--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `enabledProductTypes` varchar(120) DEFAULT '' NOT NULL;