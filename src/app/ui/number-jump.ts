import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NUMBER_JUMP_DELAY_MS, addDigit, songsForNumber, startsNumberJump } from '../core/number-jump';
import { Song } from '../core/models';
import { IT } from '../i18n/it';
import { FolderService } from '../services/folder.service';
import { LibraryService } from '../services/library.service';

/**
 * "Vai al numero" (computer keyboard, Benji 2026-11-13): type a song's
 * number anywhere — library, a song, setlists — and a small box shows the
 * number and the song's title; Enter opens it, or it opens by itself after
 * a short pause. Esc cancels, ⌫ takes back a digit. Not in the editor or in
 * presentation mode (see startsNumberJump). Phones without a keyboard never
 * send these keys, so nothing changes there.
 * Each folder can have its own numbers (1.49): when a number means several
 * songs, the box lists them with their folder; ↑ ↓ choose, Enter opens.
 */
@Component({
  selector: 'app-number-jump',
  host: { '(document:keydown)': 'onKeydown($event)' },
  template: `
    @if (digits()) {
      <div class="box" role="status" aria-live="polite">
        <span class="label">{{ t.label }}</span>
        <span class="number">{{ digits() }}</span>
        @let found = songs();
        @if (found.length > 1) {
          <ul class="choices">
            @for (match of found; track match.id) {
              <li [class.on]="$index === chosen()">
                <span class="choice-title">{{ match.title }}</span>
                <span class="where">{{ homeName(match) }}</span>
              </li>
            }
          </ul>
        } @else if (found.length) {
          <span class="title">{{ found[0].title }}</span>
          @if (found[0].home) {
            <span class="where">{{ homeName(found[0]) }}</span>
          }
        } @else {
          <span class="title none">{{ t.none }}</span>
        }
        <span class="hint">{{ found.length > 1 ? t.chooseHint : found.length ? t.hint : t.cancelHint }}</span>
      </div>
    }
  `,
  styles: `
    .box {
      position: fixed;
      top: 28%;
      left: 50%;
      z-index: 30;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--space-1);
      width: max-content;
      min-width: 280px;
      max-width: min(480px, calc(100vw - 2 * var(--page-x)));
      padding: var(--space-5) var(--space-8) var(--space-4);
      border: 1px solid var(--border);
      border-radius: var(--radius-l);
      background: var(--bg-elev-1);
      box-shadow: var(--shadow);
      text-align: center;
      transform: translateX(-50%);
      pointer-events: none;
      animation: appear 0.12s ease-out;
    }
    @keyframes appear {
      from {
        opacity: 0;
        transform: translateX(-50%) scale(0.96);
      }
    }
    .label {
      color: var(--text-muted);
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .number {
      color: var(--accent);
      font-family: var(--font-heading);
      font-size: 56px;
      font-weight: 700;
      line-height: 1.05;
      font-variant-numeric: tabular-nums;
    }
    .title {
      max-width: 100%;
      overflow: hidden;
      color: var(--text);
      font-size: 19px;
      font-weight: 700;
      text-overflow: ellipsis;
      white-space: nowrap;

      &.none {
        color: var(--text-muted);
        font-weight: 400;
      }
    }
    .where {
      color: var(--text-muted);
      font-size: 14px;
    }
    .choices {
      display: flex;
      flex-direction: column;
      gap: 2px;
      width: 100%;
      margin: var(--space-1) 0 0;
      padding: 0;
      list-style: none;
      text-align: left;

      li {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: var(--space-4);
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-s);

        &.on {
          background: var(--highlight-amber);
          box-shadow: inset 0 0 0 1.5px var(--accent);
        }
      }
    }
    .choice-title {
      overflow: hidden;
      font-size: 17px;
      font-weight: 700;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hint {
      margin-top: var(--space-2);
      color: var(--text-muted);
      font-size: 13px;
    }
    @media (prefers-reduced-motion: reduce) {
      .box {
        animation: none;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NumberJump {
  protected readonly t = IT.numberJump;
  private readonly library = inject(LibraryService);
  private readonly router = inject(Router);

  private readonly folders = inject(FolderService);

  protected readonly digits = signal('');
  /** The songs the number can mean, in the folder open in the library (see songsForNumber). */
  protected readonly songs = computed(() => songsForNumber(this.library.songs(), this.digits(), this.folders.currentFolder()));
  /** Which of several songs ↑ ↓ picked. */
  protected readonly chosen = signal(0);

  /** "Generale" or the folder whose numbers the song uses. */
  protected homeName(song: Song): string {
    return song.home ? (this.folders.byId().get(song.home)?.name ?? '') : this.t.main;
  }
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected onKeydown(event: KeyboardEvent): void {
    const digits = this.digits();
    if (!digits) {
      const starts = startsNumberJump({
        key: event.key,
        modifier: event.ctrlKey || event.metaKey || event.altKey,
        typing: isTyping(event.target),
        dialogOpen: !!document.querySelector('dialog[open]'),
        url: this.router.url,
      });
      if (!starts) return;
      event.preventDefault();
      this.set(addDigit('', event.key)!);
      return;
    }

    const next = addDigit(digits, event.key);
    if (next !== null) {
      event.preventDefault();
      this.set(next);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      this.set(digits.slice(0, -1));
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && this.songs().length > 1) {
      event.preventDefault();
      const count = this.songs().length;
      this.chosen.update((i) => (i + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.openNow();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.close();
    } else if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
      this.close(); // any other key: it was not a number after all
    }
  }

  private set(digits: string): void {
    this.digits.set(digits);
    this.chosen.set(0);
    clearTimeout(this.timer);
    // Several songs with that number: wait for ↑ ↓ and Enter instead of guessing.
    if (digits && this.songs().length <= 1) this.timer = setTimeout(() => this.openNow(), NUMBER_JUMP_DELAY_MS);
  }

  /** Opens the song shown (or picked) in the box; with no song for that number the box just goes away. */
  private openNow(): void {
    const song = this.songs()[this.chosen()] ?? null;
    this.close();
    if (song && this.router.url.split(/[?#]/)[0] !== `/canto/${song.id}`) void this.router.navigate(['/canto', song.id]);
  }

  private close(): void {
    clearTimeout(this.timer);
    this.digits.set('');
  }
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}
