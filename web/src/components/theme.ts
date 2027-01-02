import { themeCss, type Look } from "@app/shared";

// the same choice in the other tabs, and in the pictures of the handbook
window.addEventListener("storage", (e) => {
  if (e.key === "theme" && e.newValue) document.documentElement.classList.toggle("dark", e.newValue === "dark");
});

export function toggleTheme() {
  const dark = !document.documentElement.classList.contains("dark");
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.theme = dark ? "dark" : "light";
  } catch {
    /* private mode */
  }
}

/** Draws the application in these colours, over those it opened with (`/api/theme/style.css`). */
export function showLook(look: Look) {
  const style = document.getElementById("look") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "look" }));
  const css = themeCss(look);
  if (style.textContent !== css) style.textContent = css;
}

/** The icon of the browser tab, asked again when it changes. */
export function showTabIcon({ color, logo }: Look & { logo: string | null }) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const href = `/api/theme/icon?v=${logo ?? color.slice(1)}`;
  if (link && link.getAttribute("href") !== href) link.href = href;
}
