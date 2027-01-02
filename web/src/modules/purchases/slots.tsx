import { useNavigate } from "react-router";
import { ShoppingCart } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { Button } from "@/components/ui/button";
import type { SlotProps } from "@/modules/slots";
import { PURCHASE_SLUGS } from "./api";
import type { OrderRequest } from "./split";

/** "Réapprovisionner" at the top of the stock page: a new order with the articles selected, to check before anything is created. */
export function ReplenishButton({ warehouseId, variantIds }: SlotProps["stock.levels.selection"]) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const allowed = can("purchases.order.edit");
  const order = () => navigate(`/purchases/new/${PURCHASE_SLUGS.order}`, { state: { order: { variantIds, warehouseId } satisfies OrderRequest } });
  useHotkey("mod+enter", order, { enabled: allowed });
  if (!allowed) return null;
  return <Button variant="primary" icon={<ShoppingCart size={13} />} shortcut="mod+enter" onClick={order}>Réapprovisionner</Button>;
}
