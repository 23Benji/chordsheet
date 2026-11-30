// "Vai al numero" (computer keyboard): type a song's number anywhere and it
// opens. Pure functions, unit-tested (the box on screen is ui/number-jump.ts).

import { entryKey, folderEntries } from './folders';
import { Folder } from './models';
import { Versioned, groupVersions, mainVersion } from './versions';

/** The songbook's numbers have at most 4 digits. */
export const NUMBER_JUMP_MAX_DIGITS = 4;
/** Stop typing this long and the song opens by itself (Enter opens it right away). */
export const NUMBER_JUMP_DELAY_MS = 1500;

/** The digits typed so far plus one more key; null when the key isn't a digit that can be added. */
export function addDigit(digits: string, key: string): string | null {
  if (!/^[0-9]$/.test(key)) return null;
  if (digits === '' && key === '0') return null; // no song 0, and "07" would read oddly
  if (digits.length >= NUMBER_JUMP_MAX_DIGITS) return digits;
  return digits + key;
}

/**
 * The songs a typed number can mean (main version of each), best first.
 * Each folder can number its own songs, so "12" can be several songs:
 * - inside a folder: that folder's own 12 if it numbers songs; else the 12
 *   filed in that folder; else any 12 (as in "Tutti i canti")
 * - in "Tutti i canti": every 12, the main songbook's first.
 * One song opens by itself; several are listed to choose from.
 */
export function songsForNumber<T extends Versioned>(songs: readonly T[], digits: string, folder: Folder | null = null): T[] {
  if (!digits) return [];
  const number = Number(digits);
  const all = [...groupVersions(songs.filter((s) => s.number === number)).values()]
    .map(mainVersion)
    .sort((a, b) => (a.home ?? '').localeCompare(b.home ?? ''));
  if (!folder) return all;
  const own = all.filter((s) => s.home === folder.id);
  if (own.length) return own;
  const filed = folderEntries(folder, new Map(songs.map((s) => [s.id, s])));
  const here = all.filter((s) => filed.has(entryKey(s)));
  return here.length ? here : all;
}

export interface JumpContext {
  key: string;
  /** Ctrl / Cmd / Alt held: a shortcut, not a number. */
  modifier: boolean;
  /** Focus is in a text field. */
  typing: boolean;
  /** A dialog or sheet is open. */
  dialogOpen: boolean;
  url: string;
}

/**
 * Whether a digit key starts a jump: not while writing, not in the editor
 * (digits are lyrics there), not in presentation mode (a stray key on stage
 * must never change the song — Benji's choice), not over a dialog.
 */
export function startsNumberJump(context: JumpContext): boolean {
  if (context.modifier || context.typing || context.dialogOpen) return false;
  const path = context.url.split(/[?#]/)[0];
  if (/^\/nuovo|\/modifica$|\/esibizione$/.test(path)) return false;
  return addDigit('', context.key) !== null;
}
