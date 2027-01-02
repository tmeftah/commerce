import { useNavigate } from "react-router";
import { ShoppingCart } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import type { SlotProps } from "@/modules/slots";
import { PURCHASE_SLUGS } from "./api";
import type { OrderRequest } from "./split";

/** "Réapprovisionner" on the stock page: a new order with the ticked articles, to check before anything is created. */
export function ReplenishButton({ warehouseId, variantIds }: SlotProps["stock.levels.actions"]) {
  const { can } = useAuth();
  const navigate = useNavigate();
  if (!can("purchases.order.edit")) return null;
  return (
    <Button
      icon={<ShoppingCart size={13} />}
      disabled={!variantIds.length}
      title={variantIds.length ? undefined : "Cochez d'abord les articles à commander"}
      onClick={() => navigate(`/purchases/new/${PURCHASE_SLUGS.order}`, { state: { order: { variantIds, warehouseId } satisfies OrderRequest } })}
    >
      Réapprovisionner
    </Button>
  );
}
