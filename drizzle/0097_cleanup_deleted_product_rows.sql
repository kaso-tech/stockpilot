-- Nettoyage : lignes laissées par d'anciennes suppressions de produits (le produit n'existe plus).
-- Elles faussaient le nombre de références par entrepôt. Aucune donnée d'un produit existant n'est touchée.
DELETE w FROM `warehouseStocks` w LEFT JOIN `products` p ON p.`id` = w.`productId` WHERE p.`id` IS NULL;--> statement-breakpoint
DELETE t FROM `productPriceTiers` t LEFT JOIN `products` p ON p.`id` = t.`productId` WHERE p.`id` IS NULL;--> statement-breakpoint
DELETE r FROM `warehouseReorderThresholds` r LEFT JOIN `products` p ON p.`id` = r.`productId` WHERE p.`id` IS NULL;--> statement-breakpoint
DELETE a FROM `warehouseStockAlerts` a LEFT JOIN `products` p ON p.`id` = a.`productId` WHERE p.`id` IS NULL;--> statement-breakpoint
DELETE a FROM `stockAlerts` a LEFT JOIN `products` p ON p.`id` = a.`productId` WHERE p.`id` IS NULL;--> statement-breakpoint
DELETE l FROM `stockLots` l LEFT JOIN `products` p ON p.`id` = l.`productId` WHERE p.`id` IS NULL;
