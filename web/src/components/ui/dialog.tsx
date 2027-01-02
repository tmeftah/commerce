import { Dialog as D } from "radix-ui";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Input, Field } from "./input";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  onSubmit,
  dirty,
  question,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** When set, the body is a form: Enter in a field and Ctrl/⌘+Enter submit. */
  onSubmit?: () => void;
  /** Something was typed: a click outside does nothing, Esc and × ask before losing it. */
  dirty?: boolean;
  /** Asks something: Ctrl/⌘+S, which saves elsewhere, must not answer yes. */
  question?: boolean;
}) {
  const confirm = useConfirm();
  const from = useRef<HTMLElement | null>(null);
  const was = useRef(false);
  if (open && !was.current) {
    // now: a field of the dialog may take the focus as soon as it is there
    const at = document.activeElement as HTMLElement | null;
    from.current = at?.matches(":focus-visible") ? at : null;
  }
  was.current = open;
  const change = async (v: boolean) => {
    if (!v && dirty && (await confirm({ title: "Abandonner la saisie ?", message: "Ce que vous avez tapé sera perdu.", confirmLabel: "Abandonner" })) === false) return;
    onOpenChange(v);
  };
  const Body = onSubmit ? "form" : "div";
  return (
    <D.Root open={open} onOpenChange={(v) => void change(v)}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/25 animate-in backdrop-blur-[1px] dark:bg-black/50" />
        <D.Content
          className={cn(
            "fixed left-1/2 top-[12vh] z-50 flex max-h-[80vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col rounded-lg border border-border bg-panel shadow-pop outline-none animate-pop",
            className,
          )}
          onInteractOutside={dirty ? (e) => e.preventDefault() : undefined}
          // back to where the keyboard was, unless something else took the focus. Not to a button that was clicked:
          // Enter must open the line of the list, not press it again
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (document.activeElement === document.body && from.current?.isConnected) from.current.focus();
          }}
          onOpenAutoFocus={(e) => {
            // the first field rather than the × that closes
            const field = onSubmit && (e.currentTarget as HTMLElement).querySelector<HTMLElement>("input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)");
            if (field) {
              e.preventDefault();
              field.focus();
            }
          }}
          onKeyDown={(e) => {
            if (e.key.toLowerCase() === "s" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
              e.preventDefault(); // or the browser offers to save the page
              e.stopPropagation();
              if (!question) onSubmit?.();
            }
            // not with Shift: the Ctrl+Shift+Enter that asked to validate must not also answer
            if (onSubmit && e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
              e.preventDefault();
              onSubmit();
            }
          }}
        >
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-3.5">
            <div>
              <D.Title className="text-[14px] font-semibold tracking-[-0.01em]">{title}</D.Title>
              {description ? <D.Description className="mt-0.5 text-[12px] text-fg-muted">{description}</D.Description> : <D.Description className="sr-only">{String(title)}</D.Description>}
            </div>
            <D.Close className="rounded p-1 text-fg-subtle hover:bg-hover hover:text-fg" aria-label="Fermer">
              <X size={15} />
            </D.Close>
          </div>
          <Body
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmit?.();
            }}
          >
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-border bg-subtle/50 px-5 py-3 rounded-b-lg">{footer}</div>}
            {onSubmit && <button type="submit" className="hidden" />}
          </Body>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/* ---------------- confirm / prompt helpers ---------------- */

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  /** Risky: Enter cancels, Ctrl/⌘+Enter confirms (unless a reason has to be typed). */
  danger?: boolean;
  /** Information only: a single "Fermer" button. */
  alert?: boolean;
  prompt?: { label: string; placeholder?: string; required?: boolean };
  /** A second answer: resolves to "other". */
  other?: { label: string };
}
type ConfirmFn = (o: ConfirmOptions) => Promise<string | false>;

const ConfirmCtx = createContext<ConfirmFn>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { open: boolean }) | null>(null);
  const [text, setText] = useState("");
  const resolver = useRef<(v: string | false) => void>(undefined);

  const confirm = useCallback<ConfirmFn>((o) => {
    setText("");
    setState({ ...o, open: true });
    return new Promise((resolve) => (resolver.current = resolve));
  }, []);
  const close = (v: string | false) => {
    resolver.current?.(v);
    setState((s) => (s ? { ...s, open: false } : s));
  };
  const ok = () => {
    if (state?.prompt?.required && !text.trim()) return;
    close(state?.prompt ? text.trim() || "" : "ok");
  };

  const careful = !!state?.danger && !state.prompt;

  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {state && (
        <Dialog
          open={state.open}
          onOpenChange={(v) => !v && close(false)}
          title={state.title}
          question
          className={state.other ? "w-[min(500px,calc(100vw-32px))]" : "w-[min(440px,calc(100vw-32px))]"}
          onSubmit={ok}
          footer={
            <>
              {!state.alert && (
                <Button variant={careful ? "secondary" : "ghost"} autoFocus={careful} onClick={() => close(false)} shortcut="escape">
                  Annuler
                </Button>
              )}
              {state.other && <Button variant="secondary" onClick={() => close("other")}>{state.other.label}</Button>}
              <Button variant={state.danger ? "danger" : "primary"} type="submit" onClick={ok} shortcut={careful ? "mod+enter" : "enter"}>
                {state.alert ? "Fermer" : state.confirmLabel ?? "Confirmer"}
              </Button>
            </>
          }
        >
          {state.message && <div className="text-[13px] leading-relaxed text-fg-muted">{state.message}</div>}
          {state.prompt && (
            <Field label={state.prompt.label} className="mt-3">
              <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={state.prompt.placeholder} />
            </Field>
          )}
          {!state.prompt && !careful && <button autoFocus className="sr-only" type="submit" />}
        </Dialog>
      )}
    </ConfirmCtx.Provider>
  );
}
