/** Forms holding changes that are not saved yet, so that leaving the page can ask first. */
const pending = new Set<object>();

export const markUnsaved = (form: object) => void pending.add(form);
export const clearUnsaved = (form: object) => void pending.delete(form);
export const isUnsaved = (form: object) => pending.has(form);
export const hasUnsaved = () => pending.size > 0;

// closing the tab, reloading, or following an external link
window.addEventListener("beforeunload", (e) => {
  if (hasUnsaved()) e.preventDefault();
});
