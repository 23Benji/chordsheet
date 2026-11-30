import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { IT } from '../i18n/it';
import { FolderService } from '../services/folder.service';

/**
 * "Numerazione": which numbering a song's number belongs to — the main
 * songbook ("Generale") or a folder that counts on its own (1.49). Shown in
 * the editor and when importing, only once there are folders.
 * `<app-numbering-select [(home)]="home" />`, '' = Generale.
 */
@Component({
  selector: 'app-numbering-select',
  template: `
    @if (folders.folders().length) {
      <label class="numbering">
        <span class="field-label">{{ t.label }}</span>
        <select #choice (change)="home.set(choice.value)">
          <option value="" [selected]="home() === ''">{{ t.main }}</option>
          @for (folder of folders.folders(); track folder.id) {
            <option [value]="folder.id" [selected]="folder.id === home()">{{ t.folder(folder.name) }}</option>
          }
        </select>
      </label>
      @if (hint()) {
        <p class="hint">{{ hint() }}</p>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .numbering {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
    }
    .field-label {
      color: var(--text-muted);
      font-size: 13px;
    }
    select {
      max-width: 100%;
      min-height: var(--tap-small);
      padding: 0 var(--space-3);
      border: 1px solid var(--border);
      border-radius: var(--radius-s);
      background: var(--bg-elev-1);
      color: var(--text);
      font: inherit;
      font-size: 16px; // iPhone: no zoom when it opens
    }
    .hint {
      margin: var(--space-2) 0 0;
      color: var(--text-muted);
      font-size: 13px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NumberingSelect {
  protected readonly folders = inject(FolderService);
  protected readonly t = IT.numbering;
  readonly home = model('');
  readonly hint = input('');
}
