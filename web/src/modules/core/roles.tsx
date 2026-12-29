import { EXPLICIT_PERMISSIONS } from "@app/shared";
import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { LoadError, loadFailed } from "@/components/load-error";
import { DataTable } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { Checkbox, Field, Input } from "@/components/ui/input";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";

interface RoleRow {
  id: number;
  name: string;
  description: string | null;
  userCount: number;
  permissionCount: number;
}
interface ModulePerms {
  id: string;
  name: string;
  description: string;
  permissions: { key: string; label: string; group: string }[];
}

export function RolesPage() {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["/core/roles"], queryFn: () => api.get<{ items: RoleRow[] }>("/core/roles") });
  useHotkey("n", () => navigate("/admin/roles/new"));
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Rôles & permissions"
        subtitle="Chaque module définit ses propres permissions. Un utilisateur cumule celles de ses rôles."
        actions={<Button variant="primary" shortcut="n" onClick={() => navigate("/admin/roles/new")}>Nouveau rôle</Button>}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <DataTable
          tableId="core.roles"
          rows={q.data?.items ?? []}
          loading={q.isLoading}
          rowKey={(r) => r.id}
          onOpen={(r) => navigate(`/admin/roles/${r.id}`)}
          empty={loadFailed(q) ? <LoadError query={q} /> : <EmptyState icon={<ShieldCheck size={18} />} title="Aucun rôle" />}
          columns={[
            { key: "name", header: "Rôle", cell: (r) => <span className="font-medium">{r.name}</span> },
            { key: "desc", header: "Description", cell: (r) => <span className="text-fg-muted">{r.description}</span> },
            { key: "perms", header: "Permissions", align: "right", width: "120px", cell: (r) => r.permissionCount },
            { key: "users", header: "Utilisateurs", align: "right", width: "120px", cell: (r) => r.userCount },
          ]}
        />
      </div>
    </div>
  );
}

const emptyRole = { name: "", description: "", permissions: [] as string[] };

export function RoleEditor() {
  const { id: idParam } = useParams();
  const id = idParam === "new" ? null : Number(idParam);
  const back = useBack("/admin/roles");
  const confirm = useConfirm();
  const { can } = useAuth();
  const form = useForm(emptyRole);
  const { values: v, set, errors } = form;
  const role = useQuery({ queryKey: ["/core/roles", id], queryFn: () => api.get<typeof emptyRole>(`/core/roles/${id}`), enabled: !!id });
  const catalog = useQuery({ queryKey: ["/core/permissions"], queryFn: () => api.get<ModulePerms[]>("/core/permissions") });

  useEffect(() => {
    if (role.data) form.reset({ name: role.data.name, description: role.data.description ?? "", permissions: role.data.permissions });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role.data]);

  const save = useSave((body: typeof emptyRole) => (id ? api.put(`/core/roles/${id}`, body) : api.post<{ id: number }>("/core/roles", body)), {
    form,
    invalidate: [["/core/roles"]],
    success: "Rôle enregistré",
    onSuccess: back,
  });
  const remove = useSave(() => api.del(`/core/roles/${id}`), { invalidate: [["/core/roles"]], success: "Rôle supprimé", onSuccess: back });
  useHotkey(["mod+s", "mod+enter"], () => save.mutate(v), { inInputs: true });
  useHotkey("escape", back);

  const has = (k: string) => v.permissions.includes(k);
  const toggle = (k: string, on: boolean) => set("permissions", on ? [...new Set([...v.permissions, k])] : v.permissions.filter((p) => p !== k));
  /** Rights that « Tout le module » leaves out: ticked one by one. */
  const explicit = (k: string) => EXPLICIT_PERMISSIONS.includes(k);
  /** Nobody gives a right they don't have (the server refuses it too). */
  const before = role.data?.permissions ?? [];
  const grantable = (k: string) => can(k) || before.includes(k) || !explicit(k) && before.includes(`${k.split(".")[0]}.*`);
  const locked = (k: string) => !has(k) && !grantable(k);
  const toggleMany = (keys: string[], on: boolean) =>
    set("permissions", on ? [...new Set([...v.permissions, ...keys.filter(grantable)])] : v.permissions.filter((p) => !keys.includes(p)));

  const failed = [role, catalog].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === role ? "Rôle introuvable" : undefined} />;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={id ? v.name || "Rôle" : "Nouveau rôle"}
        subtitle={`${v.permissions.length} permission(s) sélectionnée(s)`}
        actions={
          <>
            {id && (
              <Button variant="ghost" icon={<Trash2 size={14} />} onClick={async () => (await confirm({ title: "Supprimer ce rôle ?", danger: true, confirmLabel: "Supprimer" })) && remove.mutate(undefined)}>
                Supprimer
              </Button>
            )}
            <Button variant="ghost" onClick={back}>Annuler</Button>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(v)} shortcut="mod+s">Enregistrer</Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[920px] flex-col gap-4">
          <Card>
            <div className="grid grid-cols-[1fr_2fr] gap-3.5">
              <Field label="Nom" error={errors.name} required>
                <Input autoFocus value={v.name} onChange={(e) => set("name", e.target.value)} invalid={!!errors.name} />
              </Field>
              <Field label="Description">
                <Input value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} />
              </Field>
            </div>
          </Card>
          {catalog.data?.map((m) => {
            const keys = m.permissions.map((p) => p.key);
            const wildcard = `${m.id}.*`;
            const all = has(wildcard);
            const groups = [...new Set(m.permissions.map((p) => p.group))];
            return (
              <Card
                key={m.id}
                title={
                  <span className="flex items-center gap-2">
                    {m.name}
                    <span className="font-normal text-fg-subtle">— {m.description}</span>
                  </span>
                }
                actions={<Checkbox checked={all} disabled={locked(wildcard)} onChange={(c) => { toggle(wildcard, c); if (c) set("permissions", [...v.permissions.filter((p) => !keys.includes(p) || explicit(p)), wildcard]); }} label={<span className="text-[12px]">Tout le module</span>} />}
              >
                <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
                  {groups.map((g) => {
                    const gp = m.permissions.filter((p) => p.group === g);
                    const allGroup = gp.every((p) => has(p.key) || locked(p.key));
                    return (
                      <div key={g}>
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{g}</span>
                          {!all && (
                            <button type="button" className="text-[11.5px] text-fg-subtle hover:text-fg" onClick={() => toggleMany(gp.map((p) => p.key), !allGroup)}>
                              {allGroup ? "Aucune" : "Toutes"}
                            </button>
                          )}
                        </div>
                        <div className="flex flex-col gap-2">
                          {gp.map((p) => (
                            <Checkbox key={p.key} checked={(all && !explicit(p.key)) || has(p.key)} disabled={(all && !explicit(p.key)) || locked(p.key)} onChange={(c) => toggle(p.key, c)} label={p.label} hint={<><code className="text-[10.5px]">{p.key}</code>{explicit(p.key) && " · non compris dans « Tout le module »"}</>} />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
