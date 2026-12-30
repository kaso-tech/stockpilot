import { dialog } from "./helpers.mjs";

export default {
  id: "vente-a-credit",
  title: "Vendre à crédit",
  demo: { products: true, customers: true, credit: true },
  steps: [
    { kind: "card", card: { kicker: "Tutoriel · Vendre", title: "Vendre à crédit", subtitle: "Le client verse un acompte et paie le reste plus tard : KasoCaisse garde le compte." },
      say: "Bonjour ! Un client veut payer une partie maintenant et le reste plus tard ? Voici comment faire une vente à crédit.", then: "/factures" },
    { caption: "Ouvrez « Factures », puis « Créer une facture »",
      say: "Une vente à crédit est toujours au nom d’un client. Ouvrez Factures, puis touchez Créer une facture.",
      run: async t => { await t.tap(t.page.getByRole("button", { name: "Créer une facture" })); await t.wait(600); } },
    { caption: "Choisissez le client",
      say: "Choisissez le client dans la liste. S’il est nouveau, vous pouvez l’ajouter dans la page Clients.",
      run: async t => { await t.tap(t.page.getByText("Sélectionner un client")); await t.wait(400); await t.tap(t.page.getByText("Issa Compaoré").last()); } },
    { caption: "Ajoutez les produits achetés",
      say: "Touchez Ajouter un produit, puis choisissez les articles : un sac de riz et un bidon d’huile.",
      run: async t => { await t.tap(t.page.getByRole("button", { name: "Ajouter un produit" })); const d = dialog(t.page); await t.tap(d.getByRole("button", { name: /Riz parfumé/ })); await t.tap(d.getByRole("button", { name: /Huile végétale/ })); await t.tap(d.getByRole("button", { name: "Terminer" })); } },
    { caption: "Touchez « Encaisser »",
      say: "Le total de la facture s’affiche. Touchez Encaisser.",
      run: async t => { await t.tap(t.page.getByRole("button", { name: "Encaisser", exact: true })); await t.wait(500); } },
    { caption: "L’acompte en espèces, le reste à crédit",
      say: "Le client verse dix mille francs en espèces. Cochez Espèces et saisissez dix mille, puis cochez Crédit : le reste est mis à son compte.",
      run: async t => {
        const d = dialog(t.page);
        await t.tap(d.getByText("Espèces", { exact: true }));
        await t.type(d.getByLabel("Montant Espèces"), "10000");
        await t.tap(d.getByText("Crédit", { exact: true }));
        await t.point(d.getByText("Écart à répartir"), 700);
      } },
    { caption: "Validez la vente",
      say: "Validez. La facture et le reçu indiquent ce qui est payé et ce qui reste à payer.",
      run: async t => { await t.tap(dialog(t.page).getByRole("button", { name: "Valider l’encaissement" })); await t.wait(900); await t.tap(dialog(t.page).getByRole("button", { name: "Terminer" })); await t.hideFinger(); } },
    { caption: "Suivez ce que vos clients vous doivent dans « Créances »",
      say: "Dans la page Créances, vous voyez à tout moment combien chaque client vous doit, et depuis quand.",
      run: async t => { await t.goto("/creances"); await t.point(t.page.getByText("Encours total").first(), 900); const row = t.page.getByText("Issa Compaoré").first(); await t.scrollTo(row); await t.point(row, 1200); } },
    { kind: "card", card: { kicker: "C’est noté !", title: "Le crédit est suivi pour vous", subtitle: "Quand le client revient payer, encaissez son versement depuis sa fiche ou depuis Créances.", footer: "Tutoriels KasoCaisse" },
      say: "Et voilà ! Quand le client revient payer, vous encaissez son versement depuis sa fiche ou depuis la page Créances." },
  ],
};
