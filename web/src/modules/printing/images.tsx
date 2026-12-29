import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Trash2 } from "lucide-react";
import { LIMITS } from "@app/shared";
import { api, ApiError } from "@/lib/api";
import { useSave } from "@/lib/form";
import { imageUrl } from "@/components/print/sheet-table";
import { LoadError } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

const IMAGES = "/printing/images";
export interface PrintImage { id: number; name: string }

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** Made small enough to be kept: 1600 pixels are plenty across a page. */
async function prepare(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("Image illisible : choisissez un fichier PNG, JPEG ou WebP."); });
  const type = file.type;
  if (Math.max(picture.width, picture.height) <= 1600 && file.size <= LIMITS.imageBytes && ["image/png", "image/jpeg", "image/webp"].includes(type)) return base64(file);
  const canvas = document.createElement("canvas");
  for (let max = 1600; max >= 400; max /= 1.4) {
    const k = Math.min(1, max / Math.max(picture.width, picture.height));
    [canvas.width, canvas.height] = [Math.max(1, Math.round(picture.width * k)), Math.max(1, Math.round(picture.height * k))];
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    // PNG keeps a transparent background
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type === "image/jpeg" ? "image/jpeg" : "image/png", 0.9));
    if (blob && blob.size <= LIMITS.imageBytes) return base64(blob);
  }
  throw new Error("Cette image est trop lourde.");
}

export function useUploadImage(onDone: (image: PrintImage) => void) {
  return useSave(async (file: File) => api.post<PrintImage>(IMAGES, { name: file.name.slice(0, 120) || "Image", data: await prepare(file).catch((e: Error) => { throw new ImageError(e.message); }) }), { once: true, invalidate: [[IMAGES]], onSuccess: onDone });
}
class ImageError extends ApiError {
  constructor(message: string) { super(0, "invalid", message); }
}

/** Logos, stamps and signatures already sent, or a new one. */
export function ImageDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (id: number) => void }) {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const images = useQuery({ queryKey: [IMAGES], queryFn: async () => (await api.get<{ items: PrintImage[] }>(IMAGES)).items, enabled: open });
  const upload = useUploadImage((x) => onPick(x.id));
  const remove = useSave((id: number) => api.del(`${IMAGES}/${id}`), { once: true, onSuccess: () => void qc.invalidateQueries({ queryKey: [IMAGES] }) });
  const send = (f: File | null | undefined) => f && upload.mutate(f);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} title="Insérer une image" description="Un logo, un cachet, une signature. L'image remplit la cellule sans se déformer : fusionnez des cellules pour lui donner de la place.">
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { send(e.target.files?.[0]); e.target.value = ""; }} />
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files[0]); }}
        className={`flex items-center justify-center gap-3 rounded-lg border border-dashed py-5 text-[12.5px] text-fg-muted ${over ? "border-fg bg-hover" : "border-border-strong"}`}
      >
        <Button icon={<ImagePlus size={14} />} loading={upload.isPending} onClick={() => file.current?.click()}>Choisir un fichier</Button>
        ou déposez-le ici (PNG, JPEG, WebP)
      </div>
      {images.isError && !images.data ? <div className="mt-4"><LoadError query={images} compact /></div> : images.isLoading ? <Spinner className="mt-4" /> : (
        <div className="mt-4 grid grid-cols-4 gap-3">
          {images.data?.map((x) => (
            <div key={x.id} className="group relative">
              <button type="button" title={x.name} onClick={() => onPick(x.id)} className="flex h-20 w-full items-center justify-center rounded-md border border-border bg-white p-1.5 hover:border-border-strong">
                <img src={imageUrl(x.id)} alt={x.name} className="max-h-full max-w-full object-contain" />
              </button>
              <div className="mt-1 flex items-center gap-1 text-[11.5px] text-fg-muted">
                <span className="min-w-0 flex-1 truncate">{x.name}</span>
                <button type="button" aria-label={`Supprimer ${x.name}`} title="Supprimer" className="text-fg-subtle hover:text-danger" onClick={() => remove.mutate(x.id)}><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
