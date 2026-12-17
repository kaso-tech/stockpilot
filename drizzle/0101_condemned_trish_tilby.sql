ALTER TABLE `products` DROP INDEX `products_reference_unique`;--> statement-breakpoint
ALTER TABLE `products` ADD CONSTRAINT `products_company_reference_unique` UNIQUE(`companyId`,`reference`);