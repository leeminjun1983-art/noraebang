/**
 * The phone's Back button (and the browser's) inside a single-page app. Every open dialog adds one
 * entry to the browser history, so Back closes the dialog instead of leaving the app; the page can
 * register a handler for the entries it adds itself (its screens). Closing a dialog with its own
 * button takes its entry away again, so no Back press is ever spent on nothing.
 */
interface Layer {
  id: number;
  close: () => void;
}

const LAYER_KEY = 'gkLayer';
const layers: Layer[] = [];
let sequence = 0;
/** Entries we take away ourselves: their popstate is not a Back press of the user. */
let ignored = 0;
let navHandler: ((state: unknown) => void) | null = null;
let installed = false;
/** The page is being left (another address is loading): going back now would cancel that. */
let leaving = false;

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('popstate', (event) => {
    if (ignored > 0) {
      ignored -= 1;
      return;
    }
    const top = layers.pop();
    if (top) {
      top.close();
      return;
    }
    navHandler?.(event.state);
  });
}

const currentState = (): Record<string, unknown> => {
  const state: unknown = window.history.state;
  return state && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
};

/** Adds a history entry for something Back should close. Returns its id for `closeLayer`. */
export function openLayer(close: () => void): number {
  if (typeof window === 'undefined') return 0;
  install();
  sequence += 1;
  const id = sequence;
  layers.push({ id, close });
  window.history.pushState({ ...currentState(), [LAYER_KEY]: id }, '');
  return id;
}

/** The layer was closed in the page (not by Back): its history entry goes away too. */
export function closeLayer(id: number): void {
  const index = layers.findIndex((layer) => layer.id === id);
  if (index < 0) return; // already closed by Back
  layers.splice(index, 1);
  if ((currentState()[LAYER_KEY] as number | undefined) === id) silentBack();
}

/** Takes the newest history entry away without it counting as a Back press. */
export function silentBack(): void {
  if (typeof window === 'undefined' || leaving) return;
  install();
  ignored += 1;
  window.history.back();
}

/**
 * Opens another address of the site (a full page load, e.g. another language). Dialogs closing on
 * the way out do not take their history entries away, as that Back would cancel the new page;
 * instead the new page takes the place of a dialog's entry, so Back from it returns to this page
 * as it was before the dialog opened, with no step spent on nothing.
 */
export function leavePage(url: string): void {
  leaving = true;
  const state: unknown = window.history.state;
  const inLayer = !!state && typeof state === 'object' && LAYER_KEY in state;
  if (inLayer) window.location.replace(url);
  else window.location.assign(url);
}

/** The page's own entries (screens): called with the state of the entry Back returned to. */
export function setBackHandler(handler: (state: unknown) => void): () => void {
  install();
  navHandler = handler;
  return () => {
    if (navHandler === handler) navHandler = null;
  };
}

/** Number of dialogs that Back would close first (for tests and the page's own logic). */
export const openLayerCount = (): number => layers.length;
