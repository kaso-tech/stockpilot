ALTER TABLE `sales` ADD `collectedAt` timestamp;--> statement-breakpoint
ALTER TABLE `sales` ADD `handedOverAt` timestamp;--> statement-breakpoint
ALTER TABLE `sales` ADD `handedOverBy` int;--> statement-breakpoint
UPDATE `sales` SET `handedOverAt` = `createdAt` WHERE `channel` = 'pos' AND `status` IN ('paid', 'void');