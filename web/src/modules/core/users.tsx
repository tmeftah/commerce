import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { formatDateTime } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input } from "@/components/ui/input";
import { Badge, Dot } from "@/components/ui/misc";

interface UserRow {
  id: number;
  username: string;
  name: string;
  email: string | null;
  isActive: boolean;
  isSuperadmin: boolean;
  lastLoginAt: string | null;
  roles: string | null;
}

export function UsersPage() {
  const list = useServerList<UserRow>("/core/users", {}, 100);
  const navigate = useNavigate();
  const { id } = useParams();
  const close = useBack("/admin/users");

  return (
    <>
      <ListPage
        title="Utilisateurs"
        tableId="core.users"
        subtitle="Comptes et rôles attribués"
        list={list}
        rowKey={(r) => r.id}
        onOpen={(r) => navigate(`/admin/users/${r.id}`)}
        onCreate={() => navigate("/admin/users/new")}
        createLabel="Nouvel utilisateur"
        emptyIcon={<Users size={18} />}
        columns={[
          { key: "name", header: "Nom", cell: (r) => <span className="font-medium">{r.name}</span> },
          { key: "username", header: "Identifiant", cell: (r) => <span className="text-fg-muted">@{r.username}</span> },
          { key: "roles", header: "Rôles", cell: (r) => (r.isSuperadmin ? <Badge tone="solid">Administrateur</Badge> : <span className="text-fg-muted">{r.roles ?? "—"}</span>) },
          { key: "last", header: "Dernière connexion", cell: (r) => <span className="text-fg-muted">{formatDateTime(r.lastLoginAt) || "Jamais"}</span> },
          { key: "status", header: "Statut", width: "110px", cell: (r) => <span className="flex items-center gap-1.5 text-fg-muted"><Dot tone={r.isActive ? "ok" : "neutral"} />{r.isActive ? "Actif" : "Désactivé"}</span> },
        ]}
      />
      {id && <UserDialog id={id === "new" ? null : Number(id)} onClose={close} />}
    </>
  );
}

const empty = { username: "", name: "", email: "", isActive: true, isSuperadmin: false, roleIds: [] as number[], password: "" };

function UserDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { me } = useAuth();
  const form = useForm(empty);
  const { values: v, set, errors } = form;
  const user = useQuery({ queryKey: ["/core/users", id], queryFn: () => api.get<typeof empty & { id: number }>(`/core/users/${id}`), enabled: !!id });
  const roles = useQuery({ queryKey: ["/core/roles"], queryFn: () => api.get<{ items: { id: number; name: string; description: string | null; grantable: boolean }[] }>("/core/roles") });

  useEffect(() => {
    if (user.data) form.reset({ ...empty, ...user.data, email: user.data.email ?? "", password: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.data]);

  /** An administrator's account, seen by someone who isn't one. */
  const locked = v.isSuperadmin && !me?.user.isSuperadmin;

  const save = useSave((body: typeof empty) => (id ? api.put(`/core/users/${id}`, body) : api.post("/core/users", body)), {
    form,
    invalidate: [["/core/users"]],
    success: id ? "Utilisateur mis à jour" : "Utilisateur créé",
    onSuccess: onClose,
  });

  const failed = [user, roles].find(loadFailed);
  if (failed) {
    // never an empty form over a record that exists
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()} title="Utilisateur" footer={<Button variant="ghost" onClick={onClose}>Fermer</Button>}>
        <LoadError query={failed} notFound={failed === user ? "Utilisateur introuvable" : undefined} />
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={id ? v.name || "Utilisateur" : "Nouvel utilisateur"}
      onSubmit={() => save.mutate(v)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" loading={save.isPending} disabled={locked} title={locked ? "Seul un administrateur peut modifier ce compte." : undefined} shortcut="mod+enter">Enregistrer</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3.5">
        <Field label="Nom complet" error={errors.name} required>
          <Input autoFocus value={v.name} onChange={(e) => set("name", e.target.value)} invalid={!!errors.name} />
        </Field>
        <Field label="Identifiant" error={errors.username} required>
          <Input value={v.username} onChange={(e) => set("username", e.target.value)} invalid={!!errors.username} />
        </Field>
        <Field label="E-mail" error={errors.email}>
          <Input type="email" value={v.email ?? ""} onChange={(e) => set("email", e.target.value)} />
        </Field>
        <Field label={id ? "Nouveau mot de passe" : "Mot de passe"} error={errors.password} hint={id ? "Laisser vide pour ne pas changer" : "8 caractères minimum"} required={!id}>
          <Input type="password" autoComplete="new-password" value={v.password} onChange={(e) => set("password", e.target.value)} invalid={!!errors.password} />
        </Field>
      </div>
      <div className="mt-5">
        <div className="mb-2 text-[12px] font-medium text-fg-muted">Rôles</div>
        <div className="flex flex-col gap-2.5 rounded-lg border border-border p-3">
          {roles.data?.items.map((r) => (
            <Checkbox
              key={r.id}
              checked={v.roleIds.includes(r.id)}
              disabled={v.isSuperadmin || locked || (!r.grantable && !v.roleIds.includes(r.id))}
              onChange={(c) => set("roleIds", c ? [...v.roleIds, r.id] : v.roleIds.filter((x) => x !== r.id))}
              label={r.name}
              hint={!r.grantable && !v.roleIds.includes(r.id) ? "Donne des droits que vous n'avez pas : seul un administrateur peut l'attribuer." : r.description}
            />
          ))}
          {!roles.data?.items.length && <span className="text-[12.5px] text-fg-subtle">Aucun rôle défini.</span>}
        </div>
      </div>
      <div className="mt-5 flex flex-col gap-3">
        <Checkbox checked={v.isActive} onChange={(c) => set("isActive", c)} label="Compte actif" hint="Un compte désactivé ne peut plus se connecter." disabled={id === me?.user.id} />
        {me?.user.isSuperadmin && (
          <Checkbox checked={v.isSuperadmin} onChange={(c) => set("isSuperadmin", c)} label="Administrateur" hint="Accès total à tous les modules, sans restriction." disabled={id === me?.user.id} />
        )}
      </div>
    </Dialog>
  );
}
