import { useState } from "react";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";

/** Signs in again on top of the current page, so that what was being entered stays there. */
export function SessionExpired() {
  const { me, expired, resume, leave } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!expired || !me) return null;

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await resume(password);
      setPassword("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Serveur injoignable.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={() => {}}
      title="Session expirée"
      description="Votre saisie est conservée : reconnectez-vous puis enregistrez."
      className="w-[min(420px,calc(100vw-32px))]"
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={leave}>Changer d'utilisateur</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!password} shortcut="enter">Se reconnecter</Button>
        </>
      }
    >
      <Field label={`Mot de passe de @${me.user.username}`} error={error}>
        <Input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
    </Dialog>
  );
}
