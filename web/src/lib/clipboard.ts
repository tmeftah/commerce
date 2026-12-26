import { toast } from "sonner";

export const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Copies text, and says so. The clipboard API only exists on https or localhost: elsewhere, the older way. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else {
      await new Promise((r) => setTimeout(r, 50)); // a menu that is closing still holds the focus
      const focused = document.activeElement as HTMLElement | null;
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;opacity:0";
      // an open dialog keeps the focus inside it
      const dialogs = document.querySelectorAll('[role="dialog"][data-state="open"]');
      (dialogs[dialogs.length - 1] ?? document.body).append(area);
      area.select();
      const ok = document.execCommand("copy");
      focused?.focus({ preventScroll: true });
      area.remove();
      if (!ok) throw new Error();
    }
    toast.success(`« ${short(text.replace(/\s+/g, " "), 60)} » copié`);
    return true;
  } catch {
    toast.error("Copie impossible : le navigateur l'a refusée.");
    return false;
  }
}
