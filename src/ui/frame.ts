/**
 * Marks a Keshi page opened in a tab or a window rather than in the toolbar popup (1.0.8): there the page follows the
 * window's width, so nothing is cut off on a narrow window or at a high zoom. The toolbar popup keeps its fixed size
 * (Chrome sizes the popup from the page, so it must not follow the window). When Keshi cannot tell, nothing changes.
 */
export function markFrame(): void {
  try {
    const ext = (globalThis as { chrome?: { extension?: { getViews?: (q: { type: string }) => unknown[] } } }).chrome?.extension;
    const popups = ext?.getViews?.({ type: "popup" });
    if (!Array.isArray(popups)) return;
    if (!popups.includes(window)) document.documentElement.classList.add("tab");
  } catch {
    /* the popup layout stays */
  }
}
