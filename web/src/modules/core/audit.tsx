import { History } from "lucide-react";
import { formatDateTime } from "@/lib/utils";
import { ListPage, useServerList } from "@/components/list-page";
import { Badge } from "@/components/ui/misc";

interface Row {
  id: number;
  action: string;
  entity: string;
  entityId: number | null;
  summary: string | null;
  createdAt: string;
  userName: string | null;
}

const ACTIONS: Record<string, string> = {
  create: "Création", update: "Modification", delete: "Suppression", validate: "Validation", cancel: "Annulation",
  convert: "Transformation", correct: "Correction", link: "Rattachement", close: "Commande soldée", reopen: "Réouverture", duplicate: "Duplication", login: "Connexion", archive: "Archivage", restore: "Restauration",
  deactivate: "Désactivation", password: "Mot de passe", login_failed: "Mot de passe faux", login_blocked: "Connexion bloquée", backup: "Sauvegarde",
};

export function AuditPage() {
  const list = useServerList<Row>("/core/audit", {}, 100);
  return (
    <ListPage
      title="Journal d'activité"
      tableId="core.audit"
      subtitle="Qui a fait quoi, et quand"
      list={list}
      rowKey={(r) => r.id}
      emptyIcon={<History size={18} />}
      columns={[
        { key: "date", header: "Date", width: "150px", cell: (r) => <span className="tnum text-fg-muted">{formatDateTime(r.createdAt)}</span> },
        { key: "user", header: "Utilisateur", width: "160px", cell: (r) => r.userName ?? <span className="text-fg-subtle">Système</span> },
        { key: "action", header: "Action", width: "130px", cell: (r) => <Badge tone={r.action === "delete" || r.action === "cancel" ? "danger" : "neutral"}>{ACTIONS[r.action] ?? r.action}</Badge> },
        { key: "entity", header: "Élément", width: "200px", cell: (r) => <code className="text-[11.5px] text-fg-muted">{r.entity}{r.entityId ? ` #${r.entityId}` : ""}</code> },
        { key: "summary", header: "Détail", cell: (r) => r.summary },
      ]}
    />
  );
}
