CREATE TABLE `productModels` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`baseReference` varchar(60) NOT NULL,
	`axes` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `productModels_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `products` ADD `modelId` int;--> statement-breakpoint
ALTER TABLE `products` ADD `variantValues` json;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `variantsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `product_models_company_idx` ON `productModels` (`companyId`);--> statement-breakpoint
CREATE INDEX `products_company_model_idx` ON `products` (`companyId`,`modelId`);