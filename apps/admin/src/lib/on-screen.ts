/** More than half of the element is on screen, in a tab that is shown. */
export function onScreen(element: HTMLElement | null): boolean {
  if (!element || document.hidden) return false;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  const width = Math.max(0, Math.min(box.right, window.innerWidth) - Math.max(box.left, 0));
  const height = Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0));
  return width * height > box.width * box.height * 0.5;
}
