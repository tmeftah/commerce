import { useEffect, useId, useRef, useState } from "react";
import { Check, ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { isGrey, looksLikeAlert, mainColors, parseHexColor, shades, themeOf, THEMES, type Look, type MenuStyle, type Tint } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { CompanyMark } from "@/components/company-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WithSettings, type SettingsValues } from "../settings/form";
import { Choices, SettingRow } from "../settings/ui";
import type { SettingsSection } from "../types";
import { APPEARANCE, LookSketch, type AppearanceRecord } from "./appearance-preview";

const perm = "core.settings.manage";
type Values = SettingsValues<AppearanceRecord>;

/* ─────────── templates ─────────── */

function Templates() {
  const name = useId();
  return (
    <WithSettings source={APPEARANCE}>
      {({ v, set }) => {
        const current = themeOf(v);
        const pick = (l: Look) => { set("color", l.color); set("tint", l.tint); set("menu", l.menu); };
        return (
          <SettingRow id="theme" group wide hint={current ? "Un point de départ : la couleur, les fonds et le menu se changent ensuite un par un." : "Vous avez votre propre thème. Choisir un modèle remplace ses couleurs."}>
            <span role="radiogroup" aria-label="Thème" className="grid grid-cols-2 gap-3 min-[1500px]:grid-cols-4">
              {THEMES.map((t) => (
                <label key={t.id} className="group cursor-pointer">
                  <input type="radio" name={name} value={t.id} checked={current?.id === t.id} onChange={() => pick(t)} className="peer sr-only" />
                  <span className="block rounded-lg border border-border p-1.5 transition-colors group-hover:border-border-strong peer-checked:border-mark peer-checked:ring-1 peer-checked:ring-mark peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
                    <LookSketch look={t} />
                    <span className="flex items-start justify-between gap-2 px-1 pb-0.5 pt-2">
                      <span className="min-w-0">
                        <span className="block text-[12.5px] font-medium">{t.name}</span>
                        <span className="block text-[11.5px] text-fg-muted">{t.hint}</span>
                      </span>
                      {current?.id === t.id && <Check size={14} className="mt-0.5 shrink-0 text-mark" />}
                    </span>
                  </span>
                </label>
              ))}
            </span>
          </SettingRow>
        );
      }}
    </WithSettings>
  );
}

/* ─────────── logo ─────────── */

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error("Cette image ne peut pas être lue. Essayez un fichier PNG, JPEG, WebP ou SVG."));
  img.src = src;
});

/** Drawn again as a small PNG: light to load at every opening, and nothing of the file is kept but its picture. */
function draw(img: HTMLImageElement, size: number) {
  const [w, h] = [img.naturalWidth || size, img.naturalHeight || size];
  const k = size / Math.max(w, h);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

async function prepare(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    for (const size of [320, 240, 160]) {
      const data = draw(img, size).canvas.toDataURL("image/png");
      if (data.length <= 390_000) return data;
    }
    throw new Error("Cette image est trop lourde.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The main colours of the logo, to choose from. */
function useLogoColors(logo: string | null): string[] {
  const [colors, setColors] = useState<string[]>([]);
  useEffect(() => {
    let gone = false;
    if (!logo) return setColors([]);
    loadImage(logo).then((img) => {
      const { canvas, ctx } = draw(img, 96);
      if (!gone) setColors(mainColors(ctx.getImageData(0, 0, canvas.width, canvas.height).data));
    }, () => !gone && setColors([]));
    return () => { gone = true; };
  }, [logo]);
  return colors;
}

function Logo() {
  const { me } = useAuth();
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <WithSettings source={APPEARANCE}>
      {({ v, set, errors, changed }) => {
        const take = (f?: File) => f && void prepare(f).then((data) => set("logo", data), (e: Error) => toast.error(e.message));
        return (
          <SettingRow id="logo" group error={errors.logo} changed={changed("logo")} hint="Dans le menu, sur la page de connexion et sur l'onglet du navigateur. Une image carrée convient le mieux. Le logo de vos factures se règle dans les modèles d'impression.">
            <input ref={file} type="file" aria-label="Fichier du logo" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} />
            <span
              className={cn("flex items-center gap-3 rounded-lg border border-dashed p-2.5", over ? "border-mark bg-hover" : "border-border-strong")}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}
            >
              <CompanyMark logo={v.logo} name={me?.company.name} />
              <Button size="sm" icon={<ImagePlus size={13} />} onClick={() => file.current?.click()}>{v.logo ? "Remplacer" : "Choisir un logo"}</Button>
              {v.logo && <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => set("logo", null)}>Retirer</Button>}
            </span>
          </SettingRow>
        );
      }}
    </WithSettings>
  );
}

/* ─────────── colours ─────────── */

const IDEAS = ["#18181b", "#334155", "#155e9c", "#4338ca", "#7c2d6e", "#0f766e", "#4d6b2c", "#6f5527"];

function Swatches({ label, colors, value, onPick }: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <span role="group" aria-label={label} className="flex items-center gap-2">
      <span className="w-[120px] text-[12px] text-fg-muted">{label}</span>
      {colors.map((c) => (
        <button key={c} type="button" aria-label={c} aria-pressed={c === value} title={c} onClick={() => onPick(c)}
          className={cn("size-6 rounded-full ring-1 ring-black/15 transition-transform hover:scale-110", c === value && "outline-2 outline-offset-2 outline-mark")} style={{ background: c }} />
      ))}
    </span>
  );
}

function ColorRow({ v, set, errors, changed }: Values) {
  const [text, setText] = useState(v.color);
  const typed = parseHexColor(text);
  // chosen elsewhere: a template, a swatch, « Annuler »
  useEffect(() => setText((t) => (parseHexColor(t) === v.color ? t : v.color)), [v.color]);
  const fromLogo = useLogoColors(v.logo);
  const fill = shades(v, false).accent;
  return (
    <SettingRow id="color" group wide error={errors.color} changed={changed("color")} hint="Celle de votre enseigne. Les boutons, les graphiques et les repères la prennent, et les autres nuances s'en déduisent.">
      <span className="flex flex-col gap-3">
        <span className="flex items-center gap-2">
          <input type="color" aria-label="Choisir la couleur" value={v.color} onChange={(e) => set("color", e.target.value)} className="h-8 w-12 cursor-pointer rounded-md border border-border bg-panel p-0.5" />
          <span className="block w-[110px]">
            <Input aria-label="Code de la couleur" className="font-mono" maxLength={9} spellCheck={false} value={text} invalid={!typed}
              onChange={(e) => { setText(e.target.value); const c = parseHexColor(e.target.value); if (c) set("color", c); }} onBlur={() => setText(v.color)} />
          </span>
        </span>
        {fromLogo.length > 0 && <Swatches label="De votre logo" colors={fromLogo} value={v.color} onPick={(c) => set("color", c)} />}
        <Swatches label="Quelques idées" colors={IDEAS} value={v.color} onPick={(c) => set("color", c)} />
        {looksLikeAlert(v.color)
          ? <span role="status" className="text-[12px] text-warn">Proche de la couleur des alertes : un bouton pourrait passer pour un avertissement. Vous pouvez la garder.</span>
          : fill !== v.color && <span role="status" className="text-[12px] text-fg-muted">Un peu plus foncée sur les boutons, pour que leur texte se lise bien.</span>}
      </span>
    </SettingRow>
  );
}

const TINT_OPTIONS: { value: Tint; label: string }[] = [{ value: "none", label: "Neutres" }, { value: "soft", label: "Légers" }, { value: "strong", label: "Marqués" }];
const MENU_OPTIONS: { value: MenuStyle; label: string }[] = [{ value: "plain", label: "Simple" }, { value: "tinted", label: "Teinté" }, { value: "solid", label: "Plein" }];

const Colors = () => (
  <WithSettings source={APPEARANCE}>
    {(s) => (
      <>
        <ColorRow {...s} />
        <SettingRow id="tint" group changed={s.changed("tint")} hint={isGrey(s.v.color) ? "Sans effet avec un noir ou un gris : il n'y a pas de couleur à y mettre." : "Combien de votre couleur passe dans les fonds et les traits."}>
          <Choices label="Fonds" value={s.v.tint} onChange={(x) => s.set("tint", x)} options={TINT_OPTIONS} />
        </SettingRow>
        <SettingRow id="menu" group changed={s.changed("menu")} hint="La colonne de gauche : comme le reste, dans une nuance claire de votre couleur, ou dans votre couleur même.">
          <Choices label="Menu" value={s.v.menu} onChange={(x) => s.set("menu", x)} options={MENU_OPTIONS} />
        </SettingRow>
      </>
    )}
  </WithSettings>
);

export const appearanceSections: SettingsSection[] = [
  {
    id: "theme", page: "appearance", title: "Thème", perm, Component: Templates, order: 1,
    items: [{ id: "theme", label: "Modèle de départ", keywords: "thème apparence couleurs style design encre méditerranée olivier dune" }],
    useFacts: () => {
      const { me } = useAuth();
      return me ? [{ label: "Thème", value: themeOf(me.appearance)?.name ?? "Sur mesure" }, { label: "Logo", value: me.appearance.logo ? "ajouté" : "aucun" }] : undefined;
    },
  },
  {
    id: "logo", page: "appearance", title: "Logo", perm, Component: Logo, order: 2,
    items: [{ id: "logo", label: "Logo de l'application", keywords: "image marque enseigne icône connexion" }],
  },
  {
    id: "colors", page: "appearance", title: "Couleurs", hint: "Les textes restent lisibles quel que soit votre choix. L'orange et le rouge des alertes, le vert de ce qui va bien ne changent jamais.", perm, Component: Colors, order: 3,
    items: [
      { id: "color", label: "Votre couleur", keywords: "couleur principale marque charte boutons personnaliser" },
      { id: "tint", label: "Fonds", keywords: "couleur fond gris teinte" },
      { id: "menu", label: "Menu", keywords: "couleur colonne gauche barre latérale" },
    ],
  },
];
