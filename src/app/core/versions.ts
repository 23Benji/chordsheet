// Alternative versions of a song share the same number (123, 123b, 123c …).
// The library shows them as one entry; the song view switches between them.
//
// Numbers belong to a numbering: the main songbook, or a folder that counts
// on its own (Song.home). "12" in Giovani and "12" of the main songbook are
// two different songs, never versions of each other.

export interface Versioned {
  id: string;
  number: number | null;
  suffix: string;
  home?: string;
}

/** The numbering of a song: its home folder's id, or '' for the main songbook. */
export function homeOf(song: { home?: string }): string {
  return song.home ?? '';
}

/** The same numbering ('' / undefined = the main songbook). */
export function sameHome(a: string | undefined, b: string | undefined): boolean {
  return (a ?? '') === (b ?? '');
}

/** One key per number within its numbering, shared by all versions (null: no number). */
export function numberKey(song: { number: number | null; home?: string }): string | null {
  return song.number === null ? null : `${homeOf(song)}#${song.number}`;
}

/** numberKey → versions sorted by suffix ('' first). Songs without a number are not grouped. */
export function groupVersions<T extends Versioned>(songs: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const song of songs) {
    const key = numberKey(song);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(song);
    else groups.set(key, [song]);
  }
  for (const group of groups.values()) group.sort((a, b) => a.suffix.localeCompare(b.suffix));
  return groups;
}

/**
 * Keeps one song per number, in the given order. Because the first occurrence
 * wins, passing ranked search results keeps the best match (e.g. "123c").
 */
export function collapseVersions<T extends Versioned>(songs: readonly T[]): T[] {
  const seen = new Set<string>();
  return songs.filter((song) => {
    const key = numberKey(song);
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Main version of a group: the one without suffix, else the first. */
export function mainVersion<T extends Versioned>(group: readonly T[]): T {
  return group.find((s) => s.suffix === '') ?? group[0];
}
