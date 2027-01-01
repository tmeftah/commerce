import { describe, expect, it } from "vitest";
import { guessAsset } from "./chart";

describe("durable things named on an invoice", () => {
  it.each(["PC", "PC HP 15", "Pc portable Lenovo", "1 PC portable", "Ordinateur de bureau", "Imprimante laser", "Écran PC 24", "Écran 27 pouces", "MacBook Air"])("knows %s", (t) => expect(guessAsset(t)?.id).toBe("computer"));
  it.each(["Climatiseur 12000 BTU", "iPhone 15", "Smartphone Samsung"])("knows %s as equipment", (t) => expect(guessAsset(t)?.id).toBe("furniture"));
  it.each(["Boulons 12 pc", "Vis, boîte de 100 pc", "Prix 3 DT/pc", "Cartouche imprimante", "Souris PC", "Sac pour PC portable", "Réparation ordinateur", "Location camion", "Écran solaire", "Facture téléphone", "Boulons"])("leaves %s", (t) => expect(guessAsset(t)).toBeNull());
});
