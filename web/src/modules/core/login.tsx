import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { useAuth, type Appearance } from "@/lib/auth";
import { CompanyMark } from "@/components/company-mark";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export function LoginPage() {
  const { login } = useAuth();
  const logo = useQuery({ queryKey: ["theme"], queryFn: () => api.get<Appearance>("/theme") });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Serveur injoignable.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center bg-bg px-4">
      <div className="w-full max-w-[360px]">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <CompanyMark logo={logo.data?.logo} large />
          <div>
            <h1 className="text-[17px] font-semibold tracking-[-0.02em]">Connexion</h1>
            <p className="mt-1 text-[12.5px] text-fg-muted">Gestion commerciale</p>
          </div>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-3.5 rounded-xl border border-border bg-panel p-6 shadow-soft">
          <Field label="Identifiant">
            <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
          </Field>
          <Field label="Mot de passe">
            <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {error && <div className="rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">{error}</div>}
          <Button type="submit" variant="primary" loading={busy} disabled={!username || !password} className="mt-1 justify-center">
            Se connecter
          </Button>
        </form>
      </div>
    </div>
  );
}
