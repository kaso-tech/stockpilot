CREATE TABLE `attendanceEntries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`attendanceMemberId` int NOT NULL,
	`kind` enum('in','out','break_start','break_end') NOT NULL,
	`at` timestamp NOT NULL,
	`method` enum('kiosk','self','supervisor','correction') NOT NULL,
	`recordedByUserId` int,
	`warehouseId` int,
	`latitude` decimal(10,7),
	`longitude` decimal(10,7),
	`accuracyMeters` int,
	`distanceMeters` int,
	`photoUrl` varchar(1024),
	`note` varchar(255),
	`cancelledAt` timestamp,
	`cancelledByUserId` int,
	`cancelReason` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `attendanceEntries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `attendanceMembers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`memberType` enum('user','agent') NOT NULL,
	`memberId` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`warehouseId` int,
	`scheduleJson` text,
	`pinHash` varchar(200),
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `attendanceMembers_id` PRIMARY KEY(`id`),
	CONSTRAINT `attendance_members_unique` UNIQUE(`companyId`,`memberType`,`memberId`)
);
--> statement-breakpoint
CREATE TABLE `attendanceSupervisors` (
	`id` int AUTO_INCREMENT NOT NULL,
	`companyId` int NOT NULL,
	`userId` int NOT NULL,
	`warehouseId` int,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `attendanceSupervisors_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `payrollLines` ADD `absenceDays` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payrollLines` ADD `absenceDeductionCents` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceSupervisorEnabled` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceManagersCanClock` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceKioskEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceSelfEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendancePhotoMode` enum('off','optional','required') DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceGpsMode` enum('off','record','required') DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceGpsRadiusMeters` int;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceLateToleranceMinutes` int DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendanceAutoCloseHours` int DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE `saleSettings` ADD `attendancePayrollDeduction` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `warehouses` ADD `latitude` decimal(10,7);--> statement-breakpoint
ALTER TABLE `warehouses` ADD `longitude` decimal(10,7);--> statement-breakpoint
CREATE INDEX `attendance_entries_member_idx` ON `attendanceEntries` (`companyId`,`attendanceMemberId`,`at`);--> statement-breakpoint
CREATE INDEX `attendance_entries_company_at_idx` ON `attendanceEntries` (`companyId`,`at`);--> statement-breakpoint
CREATE INDEX `attendance_members_company_idx` ON `attendanceMembers` (`companyId`,`active`);--> statement-breakpoint
CREATE INDEX `attendance_supervisors_company_idx` ON `attendanceSupervisors` (`companyId`,`userId`);