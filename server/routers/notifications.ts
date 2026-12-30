import { and, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { agents, backupSettings, customerPortalRequests, customers, notificationPreferences, customerOrders, deliveryRuns, expenseBudgets, expenses, agentPayments, promotions, saleSettings, sellerWarehouseAssignments, userNotificationReads, warehouses } from "../../drizzle/schema";
import { can } from "@shared/permissions";
import { canOpenRoute } from "@shared/routePermissions";
import { budgetComparison, monthlyExpenseTotalCents, agentPaymentExpenseRows } from "../expenseRules";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { moneyLabel } from "../moneyLabel";
import { sortNotifications, type AppNotification } from "../notificationRules";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { isValidCompanyRule, NOTIFICATION_KIND_IDS, notificationAllowed } from "@shared/notificationKinds";
import { authorizationsRouter } from "./authorizations";
import { computeQueue, reminderSettings } from "./customerReminders";
import { ordersEnabled } from "./customerOrders";
import { runsEnabled } from "./deliveryRuns";
import { portalEnabled } from "./customerPortal";
import { expiryRouter } from "./expiry";
import { paymentDueNotifications } from "./paymentDues";
import { loadPayrollOverview } from "./payroll";
import { stockAlertNotifications } from "./warehouses";
import { attendanceNotifications } from "./attendance";
import { installmentNotifications } from "./installments";
import { staffContractNotifications } from "./staffContracts";

type Ctx = { user: { id: number; companyId: number | null; role: string; permissions?: any; name?: string | null } } & Record<string, any>;
const todayIso = () => new Date().toISOString().slice(0, 10);
const frDay = (value: string) => value.split("-").reverse().join("/");
const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count > 1 ? many : word}`;

/** Une source qui échoue (module absent, droit manquant) ne doit jamais vider toute la cloche. */
async function safely<T>(label: string, run: () => Promise<T[]>): Promise<T[]> {
  try { return await run(); } catch (error) { if (process.env.NODE_ENV !== "test") console.warn(`[notifications] ${label} ignoré :`, error instanceof Error ? error.message : error); return []; }
}

async function managedWarehouseIds(db: any, user: Ctx["user"], roles: Array<"manager" | "seller" | "cashier"> = ["manager", "seller", "cashier"]) {
  return (await db.select({ warehouseId: sellerWarehouseAssignments.warehouseId }).from(sellerWarehouseAssignments).where(and(companyScope(sellerWarehouseAssignments.companyId, user.companyId), eq(sellerWarehouseAssignments.sellerUserId, user.id), inArray(sellerWarehouseAssignments.warehouseRole, roles)))).map((row: { warehouseId: number }) => row.warehouseId) as number[];
}

/** Toutes les notifications de l'utilisateur, selon son rôle et les modules activés. */
export async function collectNotifications(db: any, ctx: Ctx): Promise<AppNotification[]> {
  const user = ctx.user;
  if (user.companyId === null) return [];
  const today = todayIso();
  const month = today.slice(0, 7);
  const items: AppNotification[] = [];
  const push = (...list: AppNotification[]) => items.push(...list);

  // Stock : ruptures et seuils rétablis.
  push(...await safely<AppNotification>("stock", async () => (await stockAlertNotifications(db, user)).filter((alert: any) => !(alert.status === "active" && alert.acknowledgedAt)).map((alert: any) => ({ key: alert.id, kind: "stock" as const, title: alert.title, detail: alert.detail, tone: alert.status === "active" ? (alert.urgency === "critical" ? "rose" as const : "amber" as const) : "violet" as const, path: "/alertes", at: alert.updatedAt.toISOString() }))));

  // Échéances (loyer, salaires, factures fournisseurs…).
  push(...await safely<AppNotification>("échéances", async () => (await paymentDueNotifications(db, user)).map(due => ({ key: due.id, kind: "due" as const, title: due.title, detail: due.detail, tone: due.tone, path: due.path, at: due.at.toISOString() }))));

  // Sauvegarde échouée : la clé change à chaque nouvel échec.
  if (can(user.role, "backups.manage", user.permissions)) push(...await safely<AppNotification>("sauvegarde", async () => {
    const row = (await db.select({ status: backupSettings.lastBackupStatus, error: backupSettings.lastBackupError, at: backupSettings.lastBackupAt, updatedAt: backupSettings.updatedAt }).from(backupSettings).where(companyScope(backupSettings.companyId, user.companyId)).limit(1))[0];
    if (row?.status !== "failed") return [];
    const at: Date = row.at ?? row.updatedAt ?? new Date();
    return [{ key: `backup:failed:${at.getTime()}`, kind: "backup" as const, title: "Sauvegarde à vérifier", detail: row.error || "La dernière sauvegarde a échoué.", tone: "rose" as const, path: "/sauvegardes", at: at.toISOString() }];
  }));

  // Paie du mois encore due : une notification par mois, mise à jour si le montant change.
  if (can(user.role, "payroll.manage", user.permissions)) push(...await safely<AppNotification>("paie", async () => {
    const overview = await loadPayrollOverview(db, user.companyId, month);
    const due = overview.balances.reduce((sum: number, balance: { dueCents: number }) => sum + Math.max(0, balance.dueCents), 0);
    const people = overview.balances.filter((balance: { dueCents: number }) => balance.dueCents > 0).length;
    return due > 0 ? [{ key: `payroll:${month}`, kind: "payroll" as const, title: "Paie à régler", detail: `${moneyLabel(due)} restent à payer à ${plural(people, "personne")} pour ${month.split("-").reverse().join("/")}.`, tone: "violet" as const, path: "/agents", at: `${today}T00:00:00.000Z` }] : [];
  }));

  // Budget des dépenses : chaque budget comparé aux dépenses de son propre périmètre (entrepôt ou entreprise).
  if (can(user.role, "expenses.manage", user.permissions) || can(user.role, "finance.notifications", user.permissions)) push(...await safely<AppNotification>("budget", async () => {
    const budgets = await db.select().from(expenseBudgets).where(and(companyScope(expenseBudgets.companyId, user.companyId), eq(expenseBudgets.yearMonth, month)));
    if (!budgets.length) return [];
    const [expenseRows, paymentRows, warehouseRows] = await Promise.all([db.select().from(expenses).where(companyScope(expenses.companyId, user.companyId)), db.select().from(agentPayments).where(companyScope(agentPayments.companyId, user.companyId)), db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(companyScope(warehouses.companyId, user.companyId))]);
    return budgets.flatMap((budget: any) => {
      const scoped = (rows: any[]) => budget.warehouseId ? rows.filter(row => row.warehouseId === budget.warehouseId) : rows;
      const spent = monthlyExpenseTotalCents(scoped(expenseRows), month) + monthlyExpenseTotalCents(agentPaymentExpenseRows(scoped(paymentRows)), month);
      const result = budgetComparison(budget.amountCents, spent, budget.warningPercent);
      if (!result.exceeded && !result.warningReached) return [];
      const where = budget.warehouseId ? warehouseRows.find((row: any) => row.id === budget.warehouseId)?.name ?? "Entrepôt" : "Entreprise";
      return [{ key: `budget:${budget.id}:${month}:${result.exceeded ? "over" : "warning"}`, kind: "budget" as const, title: result.exceeded ? "Budget dépassé" : "Seuil du budget atteint", detail: `${where} : ${moneyLabel(spent)} dépensés sur ${moneyLabel(budget.amountCents)} (${result.percentUsed} %).`, tone: result.exceeded ? "rose" as const : "amber" as const, path: "/depenses", at: `${today}T00:00:00.000Z` }];
    });
  }));

  // Lots périmés (bloqués à la vente, rappel quotidien) et lots à écouler (rappel quand leur nombre change).
  if (user.role !== "cashier" && user.role !== "agent" && canOpenRoute(user.role, "/peremptions", user.permissions)) push(...await safely<AppNotification>("péremptions", async () => {
    const summary = await expiryRouter.createCaller(ctx as any).summary();
    const list: AppNotification[] = [];
    if (summary.expiredLots) list.push({ key: `expiry:expired:${today}:${summary.expiredLots}`, kind: "expiry", title: "Lots périmés en stock", detail: `${plural(summary.expiredLots, "lot périmé", "lots périmés")}, bloqué${summary.expiredLots > 1 ? "s" : ""} à la vente : à retirer du stock.`, tone: "rose", path: "/peremptions", at: `${today}T00:00:00.000Z` });
    if (summary.soonLots) list.push({ key: `expiry:soon:${summary.soonLots}`, kind: "expiry", title: "Lots à écouler", detail: `${plural(summary.soonLots, "lot")} périme${summary.soonLots > 1 ? "nt" : ""} dans les ${summary.alertDays} jours.`, tone: "amber", path: "/peremptions", at: `${today}T00:00:00.000Z` });
    return list;
  }));

  // Autorisations de l'entreprise (produits réglementés).
  if (canOpenRoute(user.role, "/reglementations", user.permissions)) push(...await safely<AppNotification>("autorisations", async () => {
    const summary = await authorizationsRouter.createCaller(ctx as any).summary();
    if (!summary.enabled) return [];
    const list: AppNotification[] = [];
    // Seulement si des produits sont réellement bloqués : un profil sans produit n'empêche aucune opération.
    const blocking = summary.missing.filter(item => item.productCount > 0);
    if (blocking.length) list.push({ key: `authorization:missing:${today}:${blocking.map(item => item.type).join(".")}`, kind: "authorization", title: "Autorisation de l’entreprise à enregistrer", detail: blocking.map(item => `${item.type} : ${item.operations} de ${item.productCount} produit${item.productCount > 1 ? "s" : ""} bloqué${item.productCount > 1 ? "s" : ""}`).join(" · ") + ".", tone: "rose", path: "/reglementations", at: `${today}T00:00:00.000Z` });
    for (const item of summary.expiringSoon) list.push({ key: `authorization:expiring:${item.id}:${item.validUntil}:${item.urgent ? "urgent" : "soon"}`, kind: "authorization", title: "Autorisation à renouveler", detail: `${item.type} n° ${item.number} expire le ${item.validUntil ? frDay(item.validUntil) : "—"}.`, tone: item.urgent ? "rose" : "amber", path: "/reglementations", at: `${today}T00:00:00.000Z` });
    return list;
  }));

  // Relances de paiement : clients à relancer aujourd'hui, dont promesses non tenues.
  if (can(user.role, "customers.manage", user.permissions) && canOpenRoute(user.role, "/relances", user.permissions)) push(...await safely<AppNotification>("relances", async () => {
    const settings = await reminderSettings(db, user.companyId);
    if (!settings.enabled) return [];
    const due = (await computeQueue(db, user.companyId, settings, today)).filter(entry => entry.state.due);
    if (!due.length) return [];
    const broken = due.filter(entry => entry.state.due && entry.state.brokenPromise).length;
    const owed = due.reduce((sum, entry) => sum + entry.owedCents, 0);
    return [{ key: `reminders:${today}`, kind: "reminders" as const, title: broken ? "Promesses de paiement non tenues" : "Clients à relancer aujourd’hui", detail: `${plural(due.length, "client")} à relancer pour ${moneyLabel(owed)}${broken ? `, dont ${plural(broken, "promesse non tenue", "promesses non tenues")}` : ""}.`, tone: broken ? "rose" as const : "amber" as const, path: "/relances", at: `${today}T00:00:00.000Z` }];
  }));

  // Commandes clients à livrer aujourd'hui ou en retard.
  if (can(user.role, "sales.create", user.permissions) && canOpenRoute(user.role, "/commandes", user.permissions)) push(...await safely<AppNotification>("commandes", async () => {
    if (!(await ordersEnabled(db, user.companyId))) return [];
    const scope = user.role === "seller" || user.role === "cashier" ? await managedWarehouseIds(db, user) : null;
    if (scope && !scope.length) return [];
    const rows = await db.select({ id: customerOrders.id, orderNumber: customerOrders.orderNumber, expectedDate: customerOrders.expectedDate }).from(customerOrders).where(and(companyScope(customerOrders.companyId, user.companyId), eq(customerOrders.status, "open"), lte(customerOrders.expectedDate, today), ...(scope ? [inArray(customerOrders.warehouseId, scope)] : []))).orderBy(customerOrders.expectedDate).limit(100);
    if (!rows.length) return [];
    const late = rows.filter((row: any) => row.expectedDate < today).length;
    return [{ key: `orders:${today}:${rows.length}:${late}`, kind: "orders" as const, title: late ? "Commandes clients en retard" : "Commandes à livrer aujourd’hui", detail: `${plural(rows.length, "commande")} à livrer${late ? `, dont ${late} en retard` : " aujourd’hui"} : ${rows.slice(0, 3).map((row: any) => row.orderNumber).join(", ")}${rows.length > 3 ? "…" : ""}`, tone: late ? "rose" as const : "amber" as const, path: "/commandes", at: `${today}T00:00:00.000Z` }];
  }));

  // Demandes de commande reçues par le portail client : une notification par demande, jusqu'à son traitement.
  if (can(user.role, "sales.create", user.permissions) && canOpenRoute(user.role, "/commandes", user.permissions)) push(...await safely<AppNotification>("portail", async () => {
    if (!(await portalEnabled(db, user.companyId)) || !(await ordersEnabled(db, user.companyId))) return [];
    const rows = await db.select({ id: customerPortalRequests.id, totalCents: customerPortalRequests.totalCents, createdAt: customerPortalRequests.createdAt, customerName: customers.name }).from(customerPortalRequests).innerJoin(customers, eq(customers.id, customerPortalRequests.customerId)).where(and(companyScope(customerPortalRequests.companyId, user.companyId), eq(customerPortalRequests.status, "new"))).limit(20);
    return rows.map((row: any) => ({ key: `portal:request:${row.id}`, kind: "portal" as const, title: "Demande de commande en ligne", detail: `${row.customerName} : ${moneyLabel(row.totalCents)} à valider.`, tone: "amber" as const, path: "/commandes?onglet=portail", at: new Date(row.createdAt).toISOString() }));
  }));

  // Tournées : celles du livreur connecté, et celles restées ouvertes après leur date.
  if (canOpenRoute(user.role, "/tournees", user.permissions)) push(...await safely<AppNotification>("tournées", async () => {
    if (!(await runsEnabled(db, user.companyId))) return [];
    const ownAgent = (await db.select({ id: agents.id }).from(agents).where(and(eq(agents.userId, user.id), companyScope(agents.companyId, user.companyId))).limit(1))[0]?.id ?? null;
    const list: AppNotification[] = [];
    if (ownAgent) {
      const mine = await db.select({ id: deliveryRuns.id, runNumber: deliveryRuns.runNumber, runDate: deliveryRuns.runDate, status: deliveryRuns.status }).from(deliveryRuns).where(and(companyScope(deliveryRuns.companyId, user.companyId), eq(deliveryRuns.driverAgentId, ownAgent), inArray(deliveryRuns.status, ["planned", "in_progress"]), lte(deliveryRuns.runDate, today)));
      for (const run of mine) list.push({ key: `run:mine:${run.id}:${run.status}`, kind: "runs", title: run.status === "planned" ? "Tournée à faire" : "Tournée en cours", detail: `${run.runNumber} du ${frDay(run.runDate)} : ${run.status === "planned" ? "chargez la marchandise et démarrez la tournée." : "notez chaque arrêt puis faites le retour."}`, tone: run.runDate < today ? "rose" : "amber", path: `/tournees/${run.id}`, at: `${run.runDate}T00:00:00.000Z` });
    }
    // Tournée restée ouverte après sa date : pour les responsables (et les vendeurs gérants de dépôt, sur leurs dépôts).
    const managed = user.role === "seller" ? await managedWarehouseIds(db, user, ["manager"]) : null;
    if (["admin", "manager"].includes(user.role) || (managed && managed.length) || (user.role === "custom" && can(user.role, "sales.create", user.permissions))) {
      const late = await db.select({ id: deliveryRuns.id, runNumber: deliveryRuns.runNumber, runDate: deliveryRuns.runDate, driverName: deliveryRuns.driverName, driverAgentId: deliveryRuns.driverAgentId }).from(deliveryRuns).where(and(companyScope(deliveryRuns.companyId, user.companyId), inArray(deliveryRuns.status, ["planned", "in_progress"]), lt(deliveryRuns.runDate, today), ...(managed ? [inArray(deliveryRuns.warehouseId, managed)] : [])));
      for (const run of late) if (run.driverAgentId !== ownAgent) list.push({ key: `run:late:${run.id}:${today}`, kind: "runs", title: "Tournée non clôturée", detail: `${run.runNumber} du ${frDay(run.runDate)} (${run.driverName}) n’a pas fait son retour : stock et espèces à rapprocher.`, tone: "rose", path: `/tournees/${run.id}`, at: `${run.runDate}T00:00:00.000Z` });
    }
    return list;
  }));

  // Promotions qui se terminent dans 3 jours.
  if (["admin", "manager"].includes(user.role) || (user.role === "custom" && can(user.role, "catalog.price", user.permissions))) push(...await safely<AppNotification>("promotions", async () => {
    const enabled = (await db.select({ enabled: saleSettings.promotionsEnabled }).from(saleSettings).where(companyScope(saleSettings.companyId, user.companyId)).limit(1))[0]?.enabled;
    if (!enabled) return [];
    const limit = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const rows = await db.select({ id: promotions.id, name: promotions.name, endDate: promotions.endDate }).from(promotions).where(and(companyScope(promotions.companyId, user.companyId), eq(promotions.active, true), lte(promotions.startDate, today), sql`${promotions.endDate} is not null`, sql`${promotions.endDate} >= ${today}`, lte(promotions.endDate, limit)));
    return rows.map((row: any) => ({ key: `promotion:ending:${row.id}:${row.endDate}`, kind: "promotion" as const, title: "Promotion bientôt terminée", detail: `« ${row.name} » s’arrête ${row.endDate === today ? "ce soir" : `le ${frDay(row.endDate)}`}. Prolongez-la si besoin.`, tone: "violet" as const, path: "/promotions", at: `${today}T00:00:00.000Z` }));
  }));

  // Pointage : agents attendus qui n'ont pas pointé (responsables de leur site), rappel à l'agent qui pointe lui-même.
  if (can(user.role, "customers.view", user.permissions) && canOpenRoute(user.role, "/creances", user.permissions)) push(...await safely<AppNotification>("tempérament", async () => (await installmentNotifications(db, user.companyId)).map(item => ({ ...item, kind: "installments" as const }))));
  push(...await safely<AppNotification>("contrats", async () => (await staffContractNotifications(db, user)).map(item => ({ ...item, kind: "contracts" as const }))));
  push(...await safely<AppNotification>("pointage", async () => (await attendanceNotifications(db, user)).map(item => ({ ...item, kind: "attendance" as const }))));

  // Une notification n'est montrée que si l'utilisateur peut ouvrir la page où elle mène.
  return sortNotifications(items.filter(item => canOpenRoute(user.role, item.path, user.permissions)));
}

/** Réglage de l’entreprise (userId 0) et préférences de l’utilisateur. */
export async function loadNotificationPreferences(db: any, companyId: number, userId: number) {
  const rows = await db.select({ userId: notificationPreferences.userId, disabled: notificationPreferences.disabled }).from(notificationPreferences).where(and(eq(notificationPreferences.companyId, companyId), inArray(notificationPreferences.userId, [0, userId])));
  const pick = (id: number) => { const value = rows.find((row: any) => row.userId === id)?.disabled; return Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === "string") : []; };
  return { company: pick(0), mine: pick(userId) };
}

async function savePreferences(db: any, companyId: number, userId: number, disabled: string[]) {
  await db.insert(notificationPreferences).values({ companyId, userId, disabled }).onDuplicateKeyUpdate({ set: { disabled } });
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Base de données indisponible.");
  return db;
}

export const notificationsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const preferences = ctx.user.companyId === null ? { company: [], mine: [] } : await loadNotificationPreferences(db, ctx.user.companyId, ctx.user.id);
    const items = (await collectNotifications(db, ctx as any)).filter(item => notificationAllowed(item.kind, ctx.user.role, preferences.company, preferences.mine));
    const keys = items.map(item => item.key);
    const reads = keys.length ? await db.select({ key: userNotificationReads.notificationKey }).from(userNotificationReads).where(and(eq(userNotificationReads.userId, ctx.user.id), inArray(userNotificationReads.notificationKey, keys))) : [];
    const read = new Set(reads.map(row => row.key));
    const withRead = items.map(item => ({ ...item, read: read.has(item.key) }));
    return { items: withRead, unreadCount: withRead.filter(item => !item.read).length };
  }),

  /** Réglages de la cloche : types coupés par l’entreprise et types masqués par l’utilisateur. */
  preferences: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user.companyId === null) return { company: [] as string[], mine: [] as string[] };
    return loadNotificationPreferences(await requireDb(), ctx.user.companyId, ctx.user.id);
  }),
  saveCompanyPreferences: adminProcedure.input(z.object({ disabled: z.array(z.string().max(60)).max(200) })).mutation(async ({ ctx, input }) => {
    const disabled = Array.from(new Set(input.disabled.filter(isValidCompanyRule))).sort();
    await savePreferences(await requireDb(), ctx.user.companyId!, 0, disabled);
    return { disabled };
  }),
  saveMyPreferences: protectedProcedure.input(z.object({ muted: z.array(z.string().max(40)).max(40) })).mutation(async ({ ctx, input }) => {
    if (ctx.user.companyId === null) return { muted: [] as string[] };
    const muted = Array.from(new Set(input.muted.filter(kind => (NOTIFICATION_KIND_IDS as string[]).includes(kind)))).sort();
    await savePreferences(await requireDb(), ctx.user.companyId, ctx.user.id, muted);
    return { muted };
  }),

  /** Marque comme lues (clés des notifications actuellement affichées ; les plus anciennes lectures sont purgées). */
  markRead: protectedProcedure.input(z.object({ keys: z.array(z.string().min(1).max(180)).min(1).max(200) })).mutation(async ({ ctx, input }) => {
    const db = await requireDb();
    if (ctx.user.companyId === null) return { marked: 0 };
    const keys = Array.from(new Set(input.keys));
    await db.insert(userNotificationReads).values(keys.map(notificationKey => ({ companyId: ctx.user.companyId!, userId: ctx.user.id, notificationKey }))).onDuplicateKeyUpdate({ set: { readAt: new Date() } });
    await db.delete(userNotificationReads).where(and(eq(userNotificationReads.userId, ctx.user.id), lt(userNotificationReads.readAt, new Date(Date.now() - 120 * 86_400_000))));
    return { marked: keys.length };
  }),
});

