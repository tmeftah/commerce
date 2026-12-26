import { toast } from "sonner";

/** Copies text. The clipboard API only exists on https or localhost: elsewhere, the older way. */
export async function copyText(text: string) {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else {
      await new Promise((r) => setTimeout(r, 50)); // a menu that is closing still holds the focus
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;opacity:0";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      if (!ok) throw new Error();
    }
    toast.success(`« ${text} » copié`);
  } catch {
    toast.error("Copie impossible : le navigateur l'a refusée.");
  }
}
