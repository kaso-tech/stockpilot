import { InstallPrompt } from "./components/InstallPrompt";
import { PageSkeleton } from "@/components/page";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import DashboardLayout from "@/components/DashboardLayout";
import { useAuth } from "@/_core/hooks/useAuth";
import { useActiveWarehouse } from "@/contexts/ActiveWarehouseContext";
import { trpc } from "@/lib/trpc";
import NotFound from "@/pages/NotFound";
import { Route, Switch, Redirect } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { lazy, Suspense } from "react";
import { ThemeProvider } from "./contexts/ThemeContext";
import { PreferencesProvider } from "./contexts/PreferencesContext";
import { OfflineProvider } from "./contexts/OfflineContext";
import { ActiveWarehouseProvider } from "./contexts/ActiveWarehouseContext";
import { OfflineQueryCacheBridge } from "./components/OfflineQueryCacheBridge";
import { PwaUpdateNotice } from "./components/PwaUpdateNotice";
import { RoleRouteBoundary } from "./components/RoleRouteBoundary";
import { ProductPhotoCacheBridge } from "./components/ProductPhotoCacheBridge";
// Keep route shells and global providers eager, but load each feature page on
// demand. vite-plugin-pwa precaches the generated chunks for offline navigation.
const Alerts = lazy(() => import("./pages/Alerts"));
const Expiry = lazy(() => import("./pages/Expiry"));
const Authorizations = lazy(() => import("./pages/Authorizations"));
const Containers = lazy(() => import("./pages/Containers"));
const Production = lazy(() => import("./pages/Production"));
const Receivables = lazy(() => import("./pages/Receivables"));
const CustomerOrders = lazy(() => import("./pages/CustomerOrders"));
const DeliveryRuns = lazy(() => import("./pages/DeliveryRuns"));
const Profitability = lazy(() => import("./pages/Profitability"));
const Reminders = lazy(() => import("./pages/Reminders"));
const Promotions = lazy(() => import("./pages/Promotions"));
const DeliveryRunDetail = lazy(() => import("./pages/DeliveryRuns").then(module => ({ default: module.DeliveryRunDetail })));
const CustomerOrderForm = lazy(() => import("./pages/CustomerOrders").then(module => ({ default: module.CustomerOrderForm })));
const CustomerOrderDetail = lazy(() => import("./pages/CustomerOrders").then(module => ({ default: module.CustomerOrderDetail })));
const Agents = lazy(() => import("./pages/Agents"));
const AgentDetail = lazy(() => import("./pages/AgentDetail"));
const Customers = lazy(() => import("./pages/Customers"));
const CustomerDetail = lazy(() => import("./pages/CustomerDetail"));
const Home = lazy(() => import("./pages/Home"));
const AgentSpace = lazy(() => import("./pages/AgentSpace"));
const AgentQuoteCreate = lazy(() => import("./pages/AgentQuoteCreate"));
const CashierSpace = lazy(() => import("./pages/CashierSpace"));
const DepotSpace = lazy(() => import("./pages/DepotSpace"));
const Invoices = lazy(() => import("./pages/Invoices"));
const InvoiceDetail = lazy(() => import("./pages/InvoiceDetail"));
const InvoiceCreate = lazy(() => import("./pages/InvoiceCreate"));
const Quotes = lazy(() => import("./pages/Quotes"));
const Inventories = lazy(() => import("./pages/Inventories"));
const Movements = lazy(() => import("./pages/Movements"));
const PointOfSale = lazy(() => import("./pages/PointOfSale"));
const Products = lazy(() => import("./pages/Products"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const ProductModel = lazy(() => import("./pages/ProductModel"));
const VariantStock = lazy(() => import("./pages/VariantStock"));
const Serials = lazy(() => import("./pages/Serials"));
const Labels = lazy(() => import("./pages/Labels"));
const Suppliers = lazy(() => import("./pages/Suppliers"));
const SupplierDetail = lazy(() => import("./pages/SupplierDetail"));
const PurchaseOrderDetail = lazy(() => import("./pages/PurchaseOrderDetail"));
const PurchaseOrders = lazy(() => import("./pages/PurchaseOrders"));
const AuditLog = lazy(() => import("./pages/AuditLog"));
const SettingsIndex = lazy(() => import("./pages/SettingsIndex"));
const SettingsAppearance = lazy(() => import("./pages/SettingsAppearance"));
const SettingsCurrency = lazy(() => import("./pages/SettingsCurrency"));
const SettingsIdentity = lazy(() => import("./pages/SettingsIdentity"));
const SettingsFinance = lazy(() => import("./pages/SettingsFinance"));
const SettingsFiscal = lazy(() => import("./pages/SettingsFiscal"));
const SettingsModules = lazy(() => import("./pages/SettingsModules"));
const SettingsLots = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsLots })));
const SettingsCredit = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsCredit })));
const SettingsReminders = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsReminders })));
const SettingsLoyalty = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsLoyalty })));
const SettingsAttendance = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsAttendance })));
const SettingsContracts = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsContracts })));
const Attendance = lazy(() => import("./pages/Attendance"));
const AttendanceKiosk = lazy(() => import("./pages/AttendanceKiosk"));
const SettingsVouchers = lazy(() => import("./pages/SettingsModuleConfig").then(module => ({ default: module.SettingsVouchers })));
const ChangeVouchers = lazy(() => import("./pages/ChangeVouchers"));
const SettingsNotifications = lazy(() => import("./pages/SettingsNotifications"));
const Backups = lazy(() => import("./pages/Backups"));
const Expenses = lazy(() => import("./pages/Expenses"));
const Categories = lazy(() => import("./pages/Categories"));
const Units = lazy(() => import("./pages/Units"));
const SettingsPos = lazy(() => import("./pages/SettingsPos"));
const SettingsPosSection = lazy(() => import("./pages/SettingsPosSection"));
const SettingsPrinting = lazy(() => import("./pages/SettingsPrinting"));
const SettingsHistory = lazy(() => import("./pages/SettingsHistory"));
const SettingsDashboard = lazy(() => import("./pages/SettingsDashboard"));
const SettingsSecurity = lazy(() => import("./pages/SettingsSecurity"));
const DataExchange = lazy(() => import("./pages/DataExchange"));
const MyEarnings = lazy(() => import("./pages/MyEarnings"));
const SellerSpace = lazy(() => import("./pages/SellerSpace"));
const SyncJournal = lazy(() => import("./pages/SyncJournal"));
const Tickets = lazy(() => import("./pages/Tickets"));
const TermsOfUse = lazy(() => import("./pages/TermsOfUse"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const Help = lazy(() => import("./pages/Help"));
const SecurityPolicy = lazy(() => import("./pages/SecurityPolicy"));
const ContactUs = lazy(() => import("./pages/ContactUs"));
const SupportRequests = lazy(() => import("./pages/SupportRequests"));
const Warehouses = lazy(() => import("./pages/Warehouses"));
const StockTransfers = lazy(() => import("./pages/StockTransfers"));
const WarehouseComparison = lazy(() => import("./pages/WarehouseComparison"));
const Pricing = lazy(() => import("./pages/Pricing"));
const PlatformAdmin = lazy(() => import("./pages/PlatformAdmin"));
const PaymentDues = lazy(() => import("./pages/PaymentDues"));
const Treasury = lazy(() => import("./pages/Treasury"));
const SubscriptionBilling = lazy(() => import("./pages/SubscriptionBilling"));
const ForgotPassword = lazy(() => import("./pages/AccountRecovery").then(module => ({ default: module.ForgotPassword })));
const ResetPassword = lazy(() => import("./pages/AccountRecovery").then(module => ({ default: module.ResetPassword })));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
const CustomerPortal = lazy(() => import("./pages/CustomerPortal"));
const SettingsUsers = lazy(() => import("./pages/SettingsUsers"));
const Accounting = lazy(() => import("./pages/Accounting"));

function PageFallback() {
  return <PageSkeleton />;
}

/** Accueil selon le rôle : l’agent commercial arrive sur son espace. */
function HomeForRole() {
  const { user } = useAuth();
  const { activeWarehouseId } = useActiveWarehouse();
  // Vendeur gérant de l’entrepôt actif : son tableau de bord de dépôt.
  const managed = trpc.depotSpace.managedWarehouses.useQuery(undefined, { enabled: user?.role === "seller" });
  if (user?.role === "agent") return <AgentSpace />;
  if (user?.role === "cashier") return <CashierSpace />;
  if (user?.role === "seller") {
    if (managed.isLoading) return <PageFallback />;
    if (managed.data?.some(item => item.id === activeWarehouseId)) return <DepotSpace />;
    // Vendeur : son accueil « Ma journée » (ses ventes, ses tickets, ses gains).
    return <SellerSpace />;
  }
  return <Home />;
}

function DashboardRouter() {
  return (
    <DashboardLayout>
      <RoleRouteBoundary><Suspense fallback={<PageFallback />}><Switch>
        <Route path={"/"} component={HomeForRole} />
        <Route path={"/mon-espace/devis/nouveau"} component={AgentQuoteCreate} />
        <Route path={"/mon-espace"} component={AgentSpace} />
        <Route path={"/mes-gains"} component={MyEarnings} />
        <Route path={"/caisse"} component={CashierSpace} />
        <Route path={"/depot"} component={DepotSpace} />
        <Route path={"/pilotage-entrepots"} component={WarehouseComparison} />
        <Route path={"/pos"} component={PointOfSale} />
        <Route path={"/tickets"} component={Tickets} />
        <Route path={"/clients/:id"} component={CustomerDetail} />
        <Route path={"/clients"} component={Customers} />
        <Route path={"/factures/nouvelle"} component={() => <InvoiceCreate />} />
        <Route path={"/devis/nouveau"} component={() => <InvoiceCreate documentType="quote" />} />
        <Route path={"/devis/:id"} component={() => <InvoiceDetail documentType="quote" />} />
        <Route path={"/factures/:id"} component={() => <InvoiceDetail />} />
        <Route path={"/factures"} component={Invoices} />
        <Route path={"/devis"} component={Quotes} />
        <Route path={"/inventaires"} component={Inventories} />
        <Route path={"/agents/:beneficiaryType/:id"} component={AgentDetail} />
        <Route path={"/agents"} component={Agents} />
        <Route path={"/parametres"} component={SettingsIndex} />
        <Route path={"/parametres/apparence"} component={SettingsAppearance} />
        <Route path={"/parametres/devise"} component={SettingsCurrency} />
        <Route path={"/parametres/fiscalite"} component={SettingsFiscal} />
        <Route path={"/parametres/modules"} component={SettingsModules} />
        <Route path={"/parametres/modules/lots"} component={SettingsLots} />
        <Route path={"/parametres/modules/credit"} component={SettingsCredit} />
        <Route path={"/parametres/modules/relances"} component={SettingsReminders} />
        <Route path={"/parametres/modules/fidelite"} component={SettingsLoyalty} />
        <Route path={"/parametres/modules/avoirs"} component={SettingsVouchers} />
        <Route path={"/parametres/modules/pointage"} component={SettingsAttendance} />
        <Route path={"/parametres/modules/contrats"} component={SettingsContracts} />
        {/* Anciennes adresses des réglages, conservées pour les favoris. */}
        <Route path={"/parametres/types-produits"}><Redirect to="/parametres/modules" /></Route>
        <Route path={"/parametres/catalogue-stock"}><Redirect to="/parametres/modules" /></Route>
        <Route path={"/parametres/livraisons"}><Redirect to="/parametres/modules" /></Route>
        <Route path={"/parametres/credit"}><Redirect to="/parametres/modules/credit" /></Route>
        <Route path={"/parametres/relances"}><Redirect to="/parametres/modules/relances" /></Route>
        <Route path={"/parametres/promotions-fidelite"}><Redirect to="/parametres/modules/fidelite" /></Route>
        <Route path={"/parametres/notifications"} component={SettingsNotifications} />
        <Route path={"/parametres/identite"} component={SettingsIdentity} />
        <Route path={"/parametres/finances"} component={SettingsFinance} />
        <Route path={"/parametres/impression"} component={SettingsPrinting} />
        <Route path={"/parametres/pos/rattachement"} component={() => <SettingsPosSection section="assignment" />} />
        <Route path={"/parametres/pos/tickets"} component={() => <SettingsPosSection section="ticket" />} />
        <Route path={"/parametres/pos/paiements"} component={() => <SettingsPosSection section="payments" />} />
        <Route path={"/parametres/pos/actions-vendeurs"} component={() => <SettingsPosSection section="seller" />} />
        <Route path={"/parametres/pos"} component={SettingsPos} />
        <Route path={"/parametres/tableau-de-bord"} component={SettingsDashboard} />
        <Route path={"/parametres/securite"} component={SettingsSecurity} />
        <Route path={"/parametres/utilisateurs"} component={SettingsUsers} />
        <Route path={"/parametres/historique"} component={SettingsHistory} />
        <Route path={"/sauvegardes"} component={Backups} />
        <Route path={"/depenses"} component={Expenses} />
        <Route path={"/echeances"} component={PaymentDues} />
        <Route path={"/tresorerie"} component={Treasury} />
        <Route path={"/comptabilite"} component={Accounting} />
        <Route path={"/produits/modeles/:id"} component={ProductModel} />
        <Route path={"/produits/:id"} component={ProductDetail} />
        <Route path={"/produits"} component={Products} />
        <Route path={"/entrepots"} component={Warehouses} />
        <Route path={"/transferts-stock"} component={StockTransfers} />
        <Route path={"/categories"} component={Categories} />
        <Route path={"/unites"} component={Units} />
        <Route path={"/mouvements"} component={Movements} />
        <Route path={"/bons-commande"} component={PurchaseOrders} />
        <Route path={"/bons-commande/:id"} component={PurchaseOrderDetail} />
        <Route path={"/fournisseurs/:id"} component={SupplierDetail} />
        <Route path={"/fournisseurs"} component={Suppliers} />
        <Route path={"/alertes"} component={Alerts} />
        <Route path={"/peremptions"} component={Expiry} />
        <Route path={"/reglementations"} component={Authorizations} />
        <Route path={"/consignes"} component={Containers} />
        <Route path={"/production"} component={Production} />
        <Route path={"/creances"} component={Receivables} />
        <Route path={"/commandes"} component={CustomerOrders} />
        <Route path={"/rentabilite"} component={Profitability} />
        <Route path={"/relances"} component={Reminders} />
        <Route path={"/promotions"} component={Promotions} />
        <Route path={"/fidelite"} component={Promotions} />
        <Route path={"/avoirs"} component={ChangeVouchers} />
        <Route path={"/pointage/borne"} component={AttendanceKiosk} />
        <Route path={"/pointage"} component={Attendance} />
        <Route path={"/tournees"} component={DeliveryRuns} />
        <Route path={"/tournees/:id"} component={DeliveryRunDetail} />
        <Route path={"/commandes/nouvelle"} component={CustomerOrderForm} />
        <Route path={"/commandes/:id/modifier"} component={CustomerOrderForm} />
        <Route path={"/commandes/:id"} component={CustomerOrderDetail} />
        <Route path={"/autorisations"} component={Authorizations} />
        <Route path={"/stock-variantes"} component={VariantStock} />
        <Route path={"/numeros-serie"} component={Serials} />
        <Route path={"/etiquettes"} component={Labels} />
        <Route path={"/journal"} component={AuditLog} />
        <Route path={"/synchronisation"} component={SyncJournal} />
        <Route path={"/abonnement"} component={SubscriptionBilling} />
        <Route path={"/donnees"} component={DataExchange} />
        <Route path={"/404"} component={NotFound} />
        <Route component={NotFound} />
      </Switch></Suspense></RoleRouteBoundary>
    </DashboardLayout>
  );
}

const PlatformOverviewPage = () => <PlatformAdmin />;

function Router() {
  return <Suspense fallback={<PageFallback />}><Switch><Route path="/portail/:token" component={CustomerPortal} /><Route path="/verifier-email" component={VerifyEmail} /><Route path="/mot-de-passe-oublie" component={ForgotPassword} /><Route path="/reinitialiser-mot-de-passe" component={ResetPassword} /><Route path="/plateforme/entreprises" component={() => <PlatformAdmin page="companies" />} /><Route path="/plateforme/support" component={() => <PlatformAdmin page="support" />} /><Route path="/plateforme/operateurs" component={() => <PlatformAdmin page="operators" />} /><Route path="/plateforme/abonnements" component={() => <PlatformAdmin page="subscriptions" />} /><Route path="/plateforme/audit" component={() => <PlatformAdmin page="audit" />} /><Route path="/plateforme" component={PlatformOverviewPage} /><Route path="/tarifs" component={Pricing} /><Route path="/aide" component={Help} /><Route path="/conditions-utilisation" component={TermsOfUse} /><Route path="/politique-confidentialite" component={PrivacyPolicy} /><Route path="/politique-securite" component={SecurityPolicy} /><Route path="/contactez-nous" component={ContactUs} /><Route path="/support" component={SupportRequests} /><Route component={DashboardRouter} /></Switch></Suspense>;
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <PreferencesProvider><ActiveWarehouseProvider><OfflineProvider><OfflineQueryCacheBridge /><ProductPhotoCacheBridge /><Toaster richColors closeButton position="top-right" /><PwaUpdateNotice /><InstallPrompt /><Router /></OfflineProvider></ActiveWarehouseProvider></PreferencesProvider>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
