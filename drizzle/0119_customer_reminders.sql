CREATE TABLE `customerPaymentPromises` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`promisedDate` varchar(10) NOT NULL,
	`amountCents` int NOT NULL,
	`owedAtPromiseCents` int NOT NULL,
	`note` varchar(500),
	`status` enum('open','kept','broken','cancelled') NOT NULL DEFAULT 'open',
	`resolvedAt` timestamp,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `customerPaymentPromises_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `customerReminderSettings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`stepsJson` text,
	`templatesJson` text,
	`minAmountCents` int NOT NULL DEFAULT 0,
	`emailAutomatic` boolean NOT NULL DEFAULT false,
	`sendHour` int NOT NULL DEFAULT 8,
	`scheduleCronTaskUid` varchar(120),
	`scheduleNextAt` timestamp,
	`lastRunAt` timestamp,
	`lastRunSummary` varchar(300),
	`updatedByUserId` int,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `customerReminderSettings_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_reminder_settings_company_unique` UNIQUE(`companyId`)
);
--> statement-breakpoint
CREATE TABLE `customerReminders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`customerId` int NOT NULL,
	`anchorDue` varchar(10) NOT NULL,
	`stepOffset` int NOT NULL,
	`channel` enum('whatsapp','sms','email','call','visit') NOT NULL,
	`status` enum('sent','failed') NOT NULL DEFAULT 'sent',
	`amountCents` int NOT NULL,
	`invoiceCount` int NOT NULL DEFAULT 0,
	`message` text,
	`note` varchar(500),
	`errorMessage` varchar(300),
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `customerReminders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `automationJobRuns` MODIFY COLUMN `jobType` enum('backup','payment_due_reminders','customer_reminders') NOT NULL;--> statement-breakpoint
ALTER TABLE `customers` ADD `remindersPausedUntil` varchar(10);--> statement-breakpoint
ALTER TABLE `customers` ADD `remindersDisabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `customer_payment_promises_company_customer_idx` ON `customerPaymentPromises` (`companyId`,`customerId`,`status`);--> statement-breakpoint
CREATE INDEX `customer_reminder_settings_task_idx` ON `customerReminderSettings` (`scheduleCronTaskUid`);--> statement-breakpoint
CREATE INDEX `customer_reminders_company_customer_idx` ON `customerReminders` (`companyId`,`customerId`,`anchorDue`);--> statement-breakpoint
CREATE INDEX `customer_reminders_company_created_idx` ON `customerReminders` (`companyId`,`createdAt`);