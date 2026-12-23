import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

/** First visit with the installation's default password: nothing else is reachable until it is replaced. */
export function ChoosePasswordPage() {
  const { me, refresh, logout } = useAuth();
  const form = useForm({ current: "", next: "", confirm: "" });
  const { values: v, set, errors } = form;
  const save = useSave((b: { current: string; next: string }) => api.put("/auth/password", b), { form, success: "Mot de passe modifié", onSuccess: refresh });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (v.next !== v.confirm) return form.setErrors({ confirm: "Les mots de passe ne correspondent pas." });
    save.mutate({ current: v.current, next: v.next });
  };
  return (
    <div className="flex h-full items-center justify-center bg-bg px-4">
      <div className="w-full max-w-[400px]">
        <h1 className="text-center text-[17px] font-semibold tracking-[-0.02em]">Choisissez votre mot de passe</h1>
        <p className="mb-6 mt-1 text-center text-[12.5px] text-fg-muted">Le compte @{me?.user.username} utilise encore le mot de passe d'installation.</p>
        <form onSubmit={submit} className="flex flex-col gap-3.5 rounded-xl border border-border bg-panel p-6 shadow-soft">
          <Field label="Mot de passe actuel" error={errors.current}>
            <Input type="password" autoFocus autoComplete="current-password" value={v.current} onChange={(e) => set("current", e.target.value)} />
          </Field>
          <Field label="Nouveau mot de passe" error={errors.next} hint="8 caractères minimum">
            <Input type="password" autoComplete="new-password" value={v.next} onChange={(e) => set("next", e.target.value)} />
          </Field>
          <Field label="Confirmation" error={errors.confirm}>
            <Input type="password" autoComplete="new-password" value={v.confirm} onChange={(e) => set("confirm", e.target.value)} />
          </Field>
          <div className="mt-1 flex justify-between">
            <Button variant="ghost" onClick={() => logout()}>Se déconnecter</Button>
            <Button type="submit" variant="primary" loading={save.isPending} disabled={!v.current || !v.next}>Continuer</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
