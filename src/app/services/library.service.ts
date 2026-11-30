import { Injectable, computed, inject, signal } from '@angular/core';
import { Annotation, Folder, Song, SongPrefs, TrashEntry } from '../core/models';
import { buildSearchEntry } from '../core/search';
import { songFromChordPro, withChordPro } from '../core/song-import';
import { SongbookEntry, nextFreeSuffix } from '../core/songbook-file';
import { compareByNumber, parseFileName } from '../core/song-meta';
import { groupVersions, numberKey, sameHome } from '../core/versions';
import { DB } from '../data/db';
import { AnnotationService } from './annotation.service';
import { FolderService } from './folder.service';
import { SongPrefsService } from './song-prefs.service';
import { TrashService } from './trash.service';

/**
 * Holds the song library in memory as a signal. Components read `songs()`
 * and Angular re-renders whatever depends on it whenever it changes —
 * no manual subscriptions needed (that's the main advantage over RxJS here).
 */
/** What deleting songs removed: enough to put it all back ("Annulla"). */
export interface DeletedSongs {
  songs: Song[];
  prefs: SongPrefs[];
  annotations: Annotation[];
  /** The folders those songs were in, as they were before. */
  folders: Folder[];
}

@Injectable({ providedIn: 'root' })
export class LibraryService {
  private readonly db = inject(DB);
  private readonly annotationService = inject(AnnotationService);
  private readonly folders = inject(FolderService);
  private readonly prefsService = inject(SongPrefsService);
  private readonly trash = inject(TrashService);

  private readonly _songs = signal<Song[]>([]);
  private readonly _loaded = signal(false);

  /** All songs, sorted by number. Read-only from outside (`asReadonly`). */
  readonly songs = this._songs.asReadonly();
  readonly loaded = this._loaded.asReadonly();
  readonly isEmpty = computed(() => this._loaded() && this._songs().length === 0);

  /** `computed` caches its result and only recomputes when `songs` changes. */
  readonly byId = computed(() => new Map(this._songs().map((s) => [s.id, s])));
  readonly searchEntries = computed(() => this._songs().map(buildSearchEntry));
  /** numberKey (home + number) → all versions of that song (123, 123b, 123c …). */
  readonly versionGroups = computed(() => groupVersions(this._songs()));

  /** All versions of a song (just the song itself if it has no alternatives). */
  versionsOf(song: Song): Song[] {
    const key = numberKey(song);
    return key === null ? [song] : (this.versionGroups().get(key) ?? [song]);
  }

  /** Folders that number songs of their own (some song has them as home). */
  readonly homes = computed(() => new Set(this._songs().flatMap((s) => (s.home ? [s.home] : []))));

  async load(): Promise<void> {
    const songs = await this.db.songs.toArray();
    this._songs.set(songs.sort(compareByNumber));
    this._loaded.set(true);
  }

  /**
   * Songs shipped with the build (songs/ folder present when building). The
   * public version has none: songs are imported from files.
   */
  async bundledAvailable(): Promise<boolean> {
    try {
      const files: string[] = await fetchJson(new URL('songs-index.json', document.baseURI));
      return files.length > 0;
    } catch {
      return false;
    }
  }

  /** How many of these songs have a number + suffix that's already in the numbering `home` ('' = main). */
  countConflicts(entries: readonly SongbookEntry[], home = ''): number {
    return entries.filter((e) => {
      const song = songFromChordPro(e.chordpro, e.file, 'imported');
      return song.number !== null && !!this.findByNumber(song.number, song.suffix, undefined, home);
    }).length;
  }

  /**
   * Imports songs from files. When the number + suffix already exists:
   * - 'replace': new text, same song (personal notes kept and re-anchored)
   * - 'keepBoth': added as another version (next free letter: 12 → 12b)
   * - 'skip': left out (the song already in the library is still listed in
   *   `songIds`, so "import into folder X" files it too)
   */
  async importEntries(
    entries: readonly SongbookEntry[],
    policy: 'replace' | 'keepBoth' | 'skip',
    home = '',
  ): Promise<{ added: number; replaced: number; skipped: number; songIds: string[] }> {
    const result = { added: 0, replaced: 0, skipped: 0 };
    const added: Song[] = [];
    const replaced: Song[] = [];
    const songIds: string[] = [];
    // Numbers are compared within the numbering the songs go into (`home`).
    const here = () => [...this._songs(), ...added].filter((s) => sameHome(s.home, home));
    const taken = (number: number) => new Set(here().filter((s) => s.number === number).map((s) => s.suffix));

    for (const entry of entries) {
      const song: Song = { ...songFromChordPro(entry.chordpro, entry.file, 'imported'), ...(home ? { home } : {}) };
      const existing =
        song.number !== null ? (here().find((s) => s.number === song.number && s.suffix === song.suffix) ?? null) : null;
      if (!existing) {
        added.push(song);
        songIds.push(song.id);
        result.added++;
      } else if (policy === 'skip' || added.includes(existing)) {
        songIds.push(existing.id);
        result.skipped++;
      } else if (policy === 'replace') {
        replaced.push(withChordPro(existing, entry.chordpro));
        songIds.push(existing.id);
        result.replaced++;
      } else {
        const suffix = nextFreeSuffix(taken(song.number!));
        added.push({ ...song, suffix });
        songIds.push(song.id);
        result.added++;
      }
    }

    await this.db.songs.bulkPut([...added, ...replaced]);
    if (replaced.length) {
      // Loaded on demand: the ChordPro parser isn't needed at start-up.
      const { parseChordPro } = await import('../core/chordpro');
      for (const song of replaced) await this.annotationService.reanchorSong(song.id, parseChordPro(song.chordpro));
    }
    await requestPersistentStorage();
    await this.load();
    return { ...result, songIds: [...new Set(songIds)] };
  }

  /** Another song (not `exceptId`) that already uses this number + suffix in the numbering `home` ('' = main). */
  findByNumber(number: number, suffix: string, exceptId?: string, home = ''): Song | undefined {
    return this._songs().find(
      (s) => s.number === number && s.suffix === suffix && s.id !== exceptId && sameHome(s.home, home),
    );
  }

  /** Inserts or updates a song (editor save). */
  async saveSong(song: Song): Promise<void> {
    await this.db.songs.put(song);
    this._songs.update((songs) => [...songs.filter((s) => s.id !== song.id), song].sort(compareByNumber));
  }

  /** Deletes a song with its personal settings and notes. */
  deleteSong(id: string): Promise<DeletedSongs> {
    return this.deleteSongs([id]);
  }

  /**
   * Deletes several songs with their personal settings and notes. Setlists
   * keep their rows (shown as "song not found"), as for a single delete.
   * Each song goes to the Cestino (with its settings, notes and folders) for
   * 30 days; the return value lets "Annulla" put it all back right away.
   */
  async deleteSongs(ids: readonly string[]): Promise<DeletedSongs> {
    const gone = new Set(ids);
    const deleted: DeletedSongs = {
      songs: this._songs().filter((s) => gone.has(s.id)),
      prefs: [],
      annotations: [],
      // Every folder, Preferiti included, so "Annulla" and the Cestino put the songs back in all of them.
      folders: [...this.folders.byId().values()].filter((f) => f.songIds.some((id) => gone.has(id))),
    };
    if (!ids.length) return deleted;
    let trashed: TrashEntry[] = [];
    // A Dexie transaction: either all the deletions (and the Cestino entries) happen, or none.
    await this.db.transaction('rw', [this.db.songs, this.db.songPrefs, this.db.annotations, ...(this.db.trash ? [this.db.trash] : [])], async () => {
      deleted.prefs = (await this.db.songPrefs.bulkGet([...ids])).filter((p): p is SongPrefs => !!p);
      deleted.annotations = await this.db.annotations.where('songId').anyOf([...ids]).toArray();
      trashed = toTrash(deleted, Date.now());
      if (this.db.trash) await this.db.trash.bulkPut(trashed);
      await this.db.songs.bulkDelete([...ids]);
      await this.db.songPrefs.bulkDelete([...ids]);
      await this.db.annotations.where('songId').anyOf([...ids]).delete();
    });
    if (this.db.trash) this.trash.added(trashed);
    this._songs.update((songs) => songs.filter((s) => !gone.has(s.id)));
    this.annotationService.forgetSongs(ids);
    await this.folders.forgetSongs(ids);
    return deleted;
  }

  /** "Annulla": the deleted songs come back with their settings, notes and folders. */
  async restoreSongs(deleted: DeletedSongs): Promise<void> {
    await this.db.transaction('rw', [this.db.songs, this.db.songPrefs, this.db.annotations], async () => {
      await this.db.songs.bulkPut(deleted.songs);
      await this.db.songPrefs.bulkPut(deleted.prefs);
      await this.db.annotations.bulkPut(deleted.annotations);
    });
    const back = new Set(deleted.songs.map((s) => s.id));
    this._songs.update((songs) => [...songs.filter((s) => !back.has(s.id)), ...deleted.songs].sort(compareByNumber));
    this.prefsService.remember(deleted.prefs);
    this.annotationService.remember(deleted.annotations);
    // Only folders that still exist (one deleted meanwhile stays deleted).
    const folders = this.folders.byId();
    await this.folders.restore(...deleted.folders.filter((f) => folders.has(f.id)));
    await this.trash.remove([...back]);
  }

  /**
   * Cestino → "Ripristina": the songs come back with their settings and notes,
   * and into the folders they were in (those that still exist; the folders'
   * other changes since then are kept).
   */
  async restoreFromTrash(songIds: readonly string[]): Promise<number> {
    const wanted = new Set(songIds);
    const entries = this.trash.entries().filter((e) => wanted.has(e.songId));
    if (!entries.length) return 0;
    await this.db.transaction('rw', [this.db.songs, this.db.songPrefs, this.db.annotations], async () => {
      await this.db.songs.bulkPut(entries.map((e) => e.song));
      await this.db.songPrefs.bulkPut(entries.flatMap((e) => (e.prefs ? [e.prefs] : [])));
      await this.db.annotations.bulkPut(entries.flatMap((e) => e.annotations));
    });
    const back = new Set(entries.map((e) => e.songId));
    this._songs.update((songs) => [...songs.filter((s) => !back.has(s.id)), ...entries.map((e) => e.song)].sort(compareByNumber));
    this.prefsService.remember(entries.flatMap((e) => (e.prefs ? [e.prefs] : [])));
    this.annotationService.remember(entries.flatMap((e) => e.annotations));
    const existing = this.folders.byId();
    for (const e of entries) {
      const folderIds = e.folderIds.filter((id) => existing.has(id));
      if (folderIds.length) await this.folders.addSongs(folderIds, [e.songId]);
    }
    await this.trash.remove([...back]);
    return entries.length;
  }

  /** The original text of a bundled song (same number + suffix), for "Ripristina originale". */
  async bundledSource(song: Song): Promise<string | null> {
    if (song.number === null || song.home) return null; // the bundled songbook is the main numbering
    const base = document.baseURI;
    const files: string[] = await fetchJson(new URL('songs-index.json', base));
    const file = files.find((f) => {
      const parsed = parseFileName(f);
      return parsed.number === song.number && parsed.suffix === song.suffix;
    });
    return file ? fetchText(new URL(`songs/${encodeURIComponent(file)}`, base)) : null;
  }

  /**
   * Fetches every bundled ChordPro file (listed in songs-index.json) and stores
   * the ones whose number+suffix is not in the library yet.
   */
  async importBundled(onProgress?: (done: number, total: number) => void): Promise<number> {
    const base = document.baseURI;
    const files: string[] = await fetchJson(new URL('songs-index.json', base));
    // The bundled songbook is the main numbering: songs of folders with their own numbers don't count.
    const existing = new Set(this._songs().filter((s) => !s.home).map((s) => `${s.number}${s.suffix}`));
    const songs: Song[] = [];
    let done = 0;

    // Fetch in small parallel batches: fast, without flooding the browser.
    for (let i = 0; i < files.length; i += 12) {
      const batch = files.slice(i, i + 12);
      const texts = await Promise.all(
        batch.map((file) => fetchText(new URL(`songs/${encodeURIComponent(file)}`, base))),
      );
      texts.forEach((text, j) => {
        const song = songFromChordPro(text, batch[j], 'bundled');
        if (!existing.has(`${song.number}${song.suffix}`)) songs.push(song);
      });
      done += batch.length;
      onProgress?.(done, files.length);
    }

    await this.db.songs.bulkPut(songs);
    await requestPersistentStorage();
    await this.load();
    return songs.length;
  }
}

async function fetchText(url: URL): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

async function fetchJson<T>(url: URL): Promise<T> {
  return JSON.parse(await fetchText(url)) as T;
}

/** Asks the browser not to evict our IndexedDB data (SPEC §2). */
async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // Not supported: nothing to do.
  }
}

/** One Cestino entry per deleted song, with what belonged to it. */
function toTrash(deleted: DeletedSongs, now: number): TrashEntry[] {
  return deleted.songs.map((song) => ({
    songId: song.id,
    deletedAt: now,
    song,
    prefs: deleted.prefs.find((p) => p.songId === song.id) ?? null,
    annotations: deleted.annotations.filter((a) => a.songId === song.id),
    folderIds: deleted.folders.filter((f) => f.songIds.includes(song.id)).map((f) => f.id),
  }));
}
