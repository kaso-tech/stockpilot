import { describe, expect, it } from "vitest";
import { containerBalances, containersForLines, saleContainerStatus } from "./containers";

const deposits = new Map([[1, 1500], [2, 250]]);

describe("emballages consignés", () => {
  it("compte les emballages des lignes vendues", () => {
    const result = containersForLines([{ quantity: 5, containerId: 1 }, { quantity: 2, containerId: 1, containerQuantity: 2 }, { quantity: 3, containerId: null }]);
    expect(result.get(1)).toBe(9);
    expect(result.size).toBe(1);
  });

  it("solde client : remis, rendus, couverts par la consigne", () => {
    const [balance] = containerBalances([
      { containerId: 1, balanceDelta: 10, depositCents: 0 },
      { containerId: 1, balanceDelta: -6, depositCents: 0 },
      { containerId: 1, balanceDelta: 0, depositCents: 3000 },
    ], deposits);
    expect(balance).toMatchObject({ balance: 4, depositHeldCents: 3000, coveredUnits: 2, uncoveredUnits: 2 });
  });

  it("perte : la consigne conservée ne couvre plus rien", () => {
    const [balance] = containerBalances([
      { containerId: 1, balanceDelta: 2, depositCents: 3000 },
      { containerId: 1, balanceDelta: -2, depositCents: 0, retainedCents: 3000 },
    ], deposits);
    expect(balance).toBeUndefined();
  });

  it("fournisseur : emballages et consigne dus par l'entreprise", () => {
    const [balance] = containerBalances([
      { containerId: 2, balanceDelta: -48, depositCents: 0 },
      { containerId: 2, balanceDelta: 0, depositCents: -2500 },
      { containerId: 2, balanceDelta: 20, depositCents: 0 },
    ], deposits);
    expect(balance).toMatchObject({ balance: -28, depositHeldCents: -2500, coveredUnits: 10, uncoveredUnits: 18 });
  });

  it("règlement d'une vente", () => {
    expect(saleContainerStatus(5, { returned: 3, lost: 0, depositCents: 1500 }, 1500)).toEqual({ given: 5, returned: 3, lost: 0, covered: 1, open: 1 });
    expect(saleContainerStatus(5, { returned: 5, lost: 0, depositCents: 0 }, 1500).open).toBe(0);
  });
});
