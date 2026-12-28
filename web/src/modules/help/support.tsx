import { useState } from "react";
import { Copy, LifeBuoy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { useAuth, type Me } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { incidents } from "@/lib/incidents";
import { formatDateTime } from "@/lib/utils";
import { APP_VERSION } from "./content/changelog";

function browser() {
  const ua = navigator.userAgent;
  const m = /(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/.exec(/Edg|OPR/.test(ua) ? ua.replace(/Chrome\/\d+/, "") : ua);
  const names: Record<string, string> = { Edg: "Edge", OPR: "Opera", Version: "Safari" };
  return m ? `${names[m[1]] ?? m[1]} ${m[2]}` : "inconnu";
}

function report(me: Me | null, screen: string, story: string) {
  const errors = incidents();
  return [
    "Demande d'aide — Gestion commerciale",
    "",
    story.trim() || "(décrivez ici ce que vous vouliez faire, et ce qui s'est passé)",
    "",
    `Société : ${me?.company.name ?? ""}`,
    `Utilisateur : ${me?.user.username ?? ""}${me?.user.isSuperadmin ? " (administrateur)" : ""}`,
    `Écran : ${screen}`,
    `Version : ${APP_VERSION} · ${browser()} · fenêtre ${window.innerWidth} × ${window.innerHeight}`,
    `Date : ${formatDateTime(new Date())}`,
    "",
    errors.length ? "Derniers messages d'erreur :" : "Aucun message d'erreur depuis l'ouverture de la page.",
    ...errors.map((e) => `- ${formatDateTime(e.at)} · ${e.message} [${e.status || "réseau"} · ${e.request} · écran ${e.screen}]`),
  ].join("\n");
}

/** Last resort: everything the support will ask for, ready to paste. Nothing is sent from here. */
export function StillStuck({ screen }: { screen?: string }) {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const [story, setStory] = useState("");
  const from = screen ?? incidents()[0]?.screen ?? "manuel";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border-strong px-4 py-3">
      <div className="min-w-0"><div className="text-[13px] font-medium">Toujours bloqué ?</div><div className="text-[12.5px] text-fg-muted">Préparez un message complet : le support répondra plus vite.</div></div>
      <Button size="sm" icon={<LifeBuoy size={13} />} onClick={() => setOpen(true)}>Préparer un message pour le support</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Message pour le support" description="Relisez, copiez, puis envoyez-le comme d'habitude (e-mail, WhatsApp). Rien ne part d'ici."
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Fermer</Button><Button variant="primary" icon={<Copy size={13} />} onClick={() => void copyText(report(me, from, story))}>Copier le message</Button></>}>
        <Field label="Que vouliez-vous faire ? Que s'est-il passé ?"><Textarea autoFocus rows={3} value={story} onChange={(e) => setStory(e.target.value)} placeholder="Je voulais valider la facture de… et l'application m'a répondu…" /></Field>
        <div className="mt-4 text-[12px] font-medium text-fg-muted">Ce qui sera copié</div>
        <pre className="mt-1 max-h-[34vh] overflow-auto whitespace-pre-wrap rounded-lg bg-subtle p-3 font-sans text-[12.5px] leading-relaxed">{report(me, from, story)}</pre>
      </Dialog>
    </div>
  );
}
