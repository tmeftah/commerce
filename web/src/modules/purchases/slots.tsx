import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ShoppingCart } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import type { SlotProps } from "@/modules/slots";
import { PURCHASE_SLUGS } from "./api";

interface ReplenishResult {
  created: { id: number; supplierName: string; lines: number }[];
  skipped: { sku: string; label: string; reason: string }[];
}

/** "Réapprovisionner" on the stock page: draft purchase orders for what fell below its threshold. */
export function ReplenishButton({ warehouseId }: SlotProps["stock.levels.actions"]) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const run = useSave(() => api.post<ReplenishResult>("/purchases/replenish", { warehouseId }), {
    invalidate: [["/purchases/documents"]],
    onSuccess: (r) => {
      if (r.skipped.length) {
        toast.warning(`${r.skipped.length} article(s) sans fournisseur`, { description: r.skipped.slice(0, 5).map((s) => s.sku).join(", ") + (r.skipped.length > 5 ? "…" : "") });
      }
      if (!r.created.length) {
        if (!r.skipped.length) toast.success("Rien à commander : tout est au-dessus du seuil (en comptant les commandes en cours).");
        return;
      }
      toast.success(`${r.created.length} commande(s) fournisseur brouillon créée(s)`, { description: r.created.map((c) => `${c.supplierName} (${c.lines})`).join(" · ") });
      navigate(r.created.length === 1 ? `/purchases/${r.created[0].id}` : `/purchases/t/${PURCHASE_SLUGS.order}?status=draft`);
    },
  });
  if (!can("purchases.order.edit")) return null;
  return (
    <Button
      icon={<ShoppingCart size={13} />}
      loading={run.isPending}
      onClick={async () => {
        const ok = await confirm({
          title: "Réapprovisionner ?",
          message: `Une commande fournisseur brouillon sera préparée par fournisseur pour les articles sous leur seuil d'alerte${warehouseId ? " dans ce dépôt" : " du dépôt par défaut"}, en tenant compte des réservations et des commandes déjà passées.`,
          confirmLabel: "Préparer les commandes",
        });
        if (ok) run.mutate(undefined);
      }}
    >
      Réapprovisionner
    </Button>
  );
}
