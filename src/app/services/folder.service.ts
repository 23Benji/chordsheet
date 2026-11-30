import { Injectable, computed, inject, signal } from '@angular/core';
import { FAVORITES_ID, newFolder, sortFolders, withSongs, withoutSongs } from '../core/folders';
import { Folder } from '../core/models';
import { DB } from '../data/db';
import { IT } from '../i18n/it';

/**
 * Folders ("cartelle"), alphabetical. Methods take song ids; callers pass all
 * versions of a song (LibraryService.versionsOf) so a song and its 12b/12c
 * versions are always filed together.
 */
@Injectable({ providedIn: 'root' })
export class FolderService {
  private readonly db = inject(DB);
  private readonly _folders = signal<Folder[]>([]);

  /** The user's folders, alphabetical (Preferiti is not one of them). */
  readonly folders = computed(() => sortFolders(this._folders().filter((f) => f.id !== FAVORITES_ID)));
  /**
   * Every folder by id, Preferiti included. Preferiti is always there: until
   * the first song is added it's an empty one that isn't saved yet, so adding
   * to it works like adding to any folder (the first add saves it).
   */
  readonly byId = computed(() => {
    const map = new Map(this._folders().map((f) => [f.id, f]));
    if (!map.has(FAVORITES_ID)) map.set(FAVORITES_ID, { ...newFolder(IT.favorites.title, [], 0), id: FAVORITES_ID });
    return map;
  });
  readonly favorites = computed(() => this.byId().get(FAVORITES_ID)!);

  /** The song (any of these ids: its versions) is in Preferiti. */
  isFavorite(songIds: readonly string[]): boolean {
    const favorites = new Set(this.favorites().songIds);
    return songIds.some((id) => favorites.has(id));
  }

  /** Adds the song (all its versions) to Preferiti, or takes it out. */
  setFavorite(songIds: readonly string[], on: boolean): Promise<void> {
    return on ? this.addSongs([FAVORITES_ID], songIds) : this.removeSongs([FAVORITES_ID], songIds);
  }

  /**
   * The folder shown in the library (null = all songs). Kept here, not in the
   * library component, so "Nuovo canto" and imports can offer it as default.
   */
  readonly current = signal<string | null>(null);
  readonly currentFolder = computed(() => {
    const id = this.current();
    return id ? (this.byId().get(id) ?? null) : null;
  });

  async load(): Promise<void> {
    this._folders.set((await this.db.folders?.toArray()) ?? []);
    if (this.current() && !this.byId().has(this.current()!)) this.current.set(null);
  }

  /** Memory first (the UI reacts at once and quick edits build on each other), then IndexedDB. */
  private async put(...folders: Folder[]): Promise<void> {
    const ids = new Set(folders.map((f) => f.id));
    this._folders.update((list) => [...list.filter((f) => !ids.has(f.id)), ...folders]);
    await this.db.folders.bulkPut(folders);
  }

  async create(name: string, songIds: readonly string[] = []): Promise<Folder> {
    const folder = newFolder(name, songIds);
    await this.put(folder);
    return folder;
  }

  rename(folder: Folder, name: string): Promise<void> {
    if (folder.id === FAVORITES_ID) return Promise.resolve(); // built in: keeps its name
    return this.put({ ...folder, name: name.trim(), updatedAt: Date.now() });
  }

  /** Deletes the folder only; its songs stay in the library. Returns it, for "Annulla". */
  async remove(id: string): Promise<Folder | undefined> {
    if (id === FAVORITES_ID) return undefined; // built in: can't be deleted
    const removed = this.byId().get(id);
    if (this.current() === id) this.current.set(null);
    this._folders.update((list) => list.filter((f) => f.id !== id));
    await this.db.folders.delete(id);
    return removed;
  }

  /** "Annulla" after a delete: the folders exactly as they were (their songs too). */
  async restore(...folders: Folder[]): Promise<void> {
    if (folders.length) await this.put(...folders);
  }

  async addSongs(folderIds: readonly string[], songIds: readonly string[]): Promise<void> {
    const changed = this.changed(folderIds, (f) => withSongs(f, songIds));
    if (changed.length) await this.put(...changed);
  }

  async removeSongs(folderIds: readonly string[], songIds: readonly string[]): Promise<void> {
    const changed = this.changed(folderIds, (f) => withoutSongs(f, songIds));
    if (changed.length) await this.put(...changed);
  }

  /** Takes the songs out of `fromId` and puts them in `toId`. */
  async moveSongs(fromId: string, toId: string, songIds: readonly string[]): Promise<void> {
    if (fromId === toId) return;
    const from = this.byId().get(fromId);
    const to = this.byId().get(toId);
    if (!from || !to) return;
    await this.put(withoutSongs(from, songIds), withSongs(to, songIds));
  }

  /** A deleted song leaves every folder. */
  forgetSong(songId: string): Promise<void> {
    return this.forgetSongs([songId]);
  }

  /** Deleted songs leave every folder (one write per folder, however many songs). */
  async forgetSongs(songIds: readonly string[]): Promise<void> {
    const gone = new Set(songIds);
    await this.removeSongs(
      this._folders().filter((f) => f.songIds.some((id) => gone.has(id))).map((f) => f.id),
      songIds,
    );
  }

  private changed(folderIds: readonly string[], change: (f: Folder) => Folder): Folder[] {
    const byId = this.byId();
    return folderIds
      .map((id) => byId.get(id))
      .filter((f): f is Folder => !!f)
      .map((f) => [f, change(f)] as const)
      .filter(([before, after]) => before !== after)
      .map(([, after]) => after);
  }
}
