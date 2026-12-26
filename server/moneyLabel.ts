import { formatMoney } from "@shared/money";
import { currentCurrency } from "./companyCurrency";

// Montant lisible pour les messages et le journal d'activité, dans la monnaie de l'entreprise. Montants en centimes (× 100).
export function moneyLabel(cents: number) {
  return formatMoney(cents, currentCurrency());
}
