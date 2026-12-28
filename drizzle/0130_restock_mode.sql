ALTER TABLE `saleSettings` ADD `restockMode` varchar(12) DEFAULT 'threshold' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `restockCoverDays` int DEFAULT 30 NOT NULL;