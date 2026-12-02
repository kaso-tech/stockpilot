-- Une seule prime d'alimentation active par membre. Les doublons (prime de la fiche + prime de groupe, ou anciennes
-- « Prime repas ») sont arrêtés : on garde la plus récente. Les règlements déjà faits ne sont jamais touchés.
-- 1. Échéances non réglées des doublons, à partir du début de la prime gardée (avant, ce sont de vraies dettes) : annulées.
UPDATE `paymentDueOccurrences` o
  JOIN `paymentDueSchedules` s ON s.`id` = o.`scheduleId`
  JOIN (SELECT `companyId`, `beneficiaryType`, `beneficiaryId`, MAX(`id`) AS `keepId` FROM `paymentDueSchedules`
        WHERE `scheduleType` = 'food_allowance' AND `status` IN ('active', 'paused') AND `beneficiaryId` IS NOT NULL
        GROUP BY `companyId`, `beneficiaryType`, `beneficiaryId` HAVING COUNT(*) > 1) k
    ON k.`companyId` = s.`companyId` AND k.`beneficiaryType` = s.`beneficiaryType` AND k.`beneficiaryId` = s.`beneficiaryId`
  JOIN `paymentDueSchedules` keep ON keep.`id` = k.`keepId`
SET o.`status` = 'cancelled', o.`resolvedAt` = NOW()
WHERE s.`scheduleType` = 'food_allowance' AND s.`status` IN ('active', 'paused') AND s.`id` <> k.`keepId`
  AND o.`paidCents` = 0 AND o.`status` NOT IN ('paid', 'cancelled', 'partially_paid') AND o.`dueAt` >= DATE(keep.`startsAt`);--> statement-breakpoint
-- 2. Échéanciers en double : archivés.
UPDATE `paymentDueSchedules` s
  JOIN (SELECT `companyId`, `beneficiaryType`, `beneficiaryId`, MAX(`id`) AS `keepId` FROM `paymentDueSchedules`
        WHERE `scheduleType` = 'food_allowance' AND `status` IN ('active', 'paused') AND `beneficiaryId` IS NOT NULL
        GROUP BY `companyId`, `beneficiaryType`, `beneficiaryId` HAVING COUNT(*) > 1) k
    ON k.`companyId` = s.`companyId` AND k.`beneficiaryType` = s.`beneficiaryType` AND k.`beneficiaryId` = s.`beneficiaryId`
SET s.`status` = 'archived', s.`endsAt` = NOW()
WHERE s.`scheduleType` = 'food_allowance' AND s.`status` IN ('active', 'paused') AND s.`id` <> k.`keepId`;--> statement-breakpoint
-- 3. La fiche suit la prime gardée : journalière → montant et jours reportés (versée chaque jour) ;
--    hebdomadaire ou mensuelle → indemnité de la fiche à 0 (jamais payée aussi par la paie du mois).
UPDATE `remunerationProfiles` p
  JOIN `paymentDueSchedules` s ON s.`companyId` = p.`companyId` AND s.`beneficiaryType` = p.`beneficiaryType` AND s.`beneficiaryId` = p.`beneficiaryId`
SET p.`dailyAllowanceCents` = IF(s.`recurrence` = 'daily', s.`amountCents`, 0),
    p.`allowanceWeekdays` = IF(s.`recurrence` = 'daily' AND (s.`dueDay` IN (6, 7) OR s.`dueDay` BETWEEN 101 AND 227), s.`dueDay`, p.`allowanceWeekdays`),
    p.`allowancePayout` = 'daily'
WHERE s.`scheduleType` = 'food_allowance' AND s.`status` = 'active';
