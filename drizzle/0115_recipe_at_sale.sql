CREATE TABLE `saleRecipeConsumptions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`saleId` int NOT NULL,
	`saleItemId` int NOT NULL,
	`productId` int NOT NULL,
	`quantity` decimal(14,3) NOT NULL,
	`returnedQuantity` decimal(14,3) NOT NULL DEFAULT 0,
	`unitCostCents` int NOT NULL DEFAULT 0,
	`lots` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `saleRecipeConsumptions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `products` ADD `soldByRecipe` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `recipes` ADD `mode` enum('production','sale') DEFAULT 'production' NOT NULL;--> statement-breakpoint
CREATE INDEX `sale_recipe_consumptions_company_sale_idx` ON `saleRecipeConsumptions` (`companyId`,`saleId`);--> statement-breakpoint
CREATE INDEX `sale_recipe_consumptions_sale_item_idx` ON `saleRecipeConsumptions` (`saleItemId`);