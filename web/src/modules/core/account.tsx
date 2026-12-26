import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Card, DescList, PageHeader } from "@/components/ui/misc";

export function AccountPage() {
  const { me } = useAuth();
  const form = useForm({ current: "", next: "", confirm: "" });
  const { values: v, set, errors } = form;
  const save = useSave((b: { current: string; next: string }) => api.put("/auth/password", b), {
    form,
    success: "Mot de passe modifié. Les autres appareils sont déconnectés.",
    onSuccess: () => form.reset({ current: "", next: "", confirm: "" }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (v.next !== v.confirm) return form.setErrors({ confirm: "Les mots de passe ne correspondent pas." });
    save.mutate({ current: v.current, next: v.next });
  };
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Mon compte" />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[560px] flex-col gap-4">
          <Card title="Profil">
            <DescList
              items={[
                { label: "Nom", value: me?.user.name },
                { label: "Identifiant", value: `@${me?.user.username}` },
                { label: "Accès", value: me?.user.isSuperadmin ? "Administrateur (accès total)" : `${me?.permissions.length} permission(s)` },
              ]}
            />
          </Card>
          <Card title="Changer le mot de passe">
            <form onSubmit={submit} className="flex flex-col gap-3.5">
              <Field label="Mot de passe actuel" error={errors.current}>
                <Input type="password" autoComplete="current-password" value={v.current} onChange={(e) => set("current", e.target.value)} />
              </Field>
              <Field label="Nouveau mot de passe" error={errors.next} hint="8 caractères minimum">
                <Input type="password" autoComplete="new-password" value={v.next} onChange={(e) => set("next", e.target.value)} />
              </Field>
              <Field label="Confirmation" error={errors.confirm}>
                <Input type="password" autoComplete="new-password" value={v.confirm} onChange={(e) => set("confirm", e.target.value)} />
              </Field>
              <div className="flex justify-end">
                <Button type="submit" variant="primary" loading={save.isPending} disabled={!v.current || !v.next}>Mettre à jour</Button>
              </div>
            </form>
          </Card>
        </div>
      </div>
    </div>
  );
}
