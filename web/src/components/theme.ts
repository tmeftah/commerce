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
