import { normalizeRoomCode } from '@gk/rooms';

/**
 * A room code typed on the start screen, on its way to the remote page of the same tab. It goes
 * through the tab's own storage, not the address: a link made by someone else can then never
 * bring a phone into a room without a question.
 */
const KEY = 'gk.join.code.v1';

/** False when this browser keeps nothing: the remote page then asks for the code itself. */
export function handOverJoinCode(code: string): boolean {
  try {
    window.sessionStorage.setItem(KEY, code);
    return true;
  } catch {
    return false;
  }
}

/** The code handed over, once: it is gone after this. */
export function takeJoinCode(): string | null {
  try {
    const code = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return normalizeRoomCode(code);
  } catch {
    return null;
  }
}
