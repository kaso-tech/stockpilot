ALTER TABLE `saleSettings` ADD `layawayEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `layawayInactivityDays` int DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `layawayCancelModes` varchar(40) DEFAULT 'refund,retain,voucher' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `layawayRetentionBasisPoints` int DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE `installmentPlans` ADD `holdUntilPaid` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `installmentPlans` ADD `collectedAt` timestamp;--> statement-breakpoint
ALTER TABLE `installmentPlans` ADD `collectedByUserId` int;--> statement-breakpoint
ALTER TABLE `installmentPlans` ADD `cancelOutcome` varchar(10);--> statement-breakpoint
ALTER TABLE `installmentPlans` ADD `retainedCents` int DEFAULT 0 NOT NULL;