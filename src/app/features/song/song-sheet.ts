import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterRenderEffect, computed, inject, input, output, signal } from '@angular/core';
import { Segment, Sheet, SheetLine, isChordNote, lyricsOnlySheet } from '../../core/chordpro';
import { IntroView } from '../../core/intro';
import { fitTabRows } from '../../core/tab-writer';
import { Annotation } from '../../core/models';
import { IT } from '../../i18n/it';
import { Icon } from '../../ui/icon';
import { sectionLabel } from './section-label';

const NO_ANNOTATIONS: Annotation[] = [];

/**
 * Renders a parsed song: chords above lyrics, plus the personal layer
 * (highlights, notes, tabs, personal chords). Pure presentation — it receives
 * an already transposed `Sheet` and the annotations grouped by line.
 */
@Component({
  selector: 'app-song-sheet',
  imports: [Icon],
  templateUrl: './song-sheet.html',
  styleUrl: './song-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.inline-chords]': "chordStyle() === 'inline'",
    '(pointerdown)': 'onPointerDown($event)',
    '(mouseover)': 'onMouseOver($event)',
    '(mouseout)': 'onMouseOut($event)',
    '(click)': 'onClick($event)',
  },
})
export class SongSheet {
  readonly sheet = input.required<Sheet>();
  /** line index → annotations of that line (already resolved by the song view). */
  readonly annotations = input<ReadonlyMap<number, Annotation[]>>(new Map());
  /** When true, clicking a line selects it (to add personal notes). */
  readonly selectable = input(false);
  readonly selectedLine = input<number | null>(null);
  readonly lineSelect = output<number>();
  /** The personal Intro card (already transposed), shown before the first section. */
  readonly intro = input<IntroView | null>(null);
  /** Click on the Intro card (when selectable): edit it. */
  readonly introEdit = output<void>();
  /** Report chords under the pointer (hover) or tapped, to show their diagram. */
  readonly diagrams = input(false);
  readonly chordHover = output<{ chord: string; rect: DOMRect } | null>();
  /** 'inline': chords in square brackets inside the lyrics instead of above. */
  readonly chordStyle = input<'above' | 'inline'>('above');
  /**
   * "Solo testo" (for singers): no chords, no Intro card, no chord diagrams,
   * no personal chords or tabs — only words, text notes and highlights.
   */
  readonly lyricsOnly = input(false);

  /** What is drawn: the sheet as given, or its words only. */
  protected readonly shown = computed(() => (this.lyricsOnly() ? lyricsOnlySheet(this.sheet()) : this.sheet()));

  protected readonly t = IT.song;
  protected readonly isChordNote = isChordNote;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** How many characters of tab fit across a Tab/Assolo block (null until measured). */
  private readonly tabWidth = signal<number | null>(null);

  /** Each Tab/Assolo as rows rebuilt to the block's width (annotation id → rows). */
  private readonly tabRows = computed(() => {
    const width = this.tabWidth();
    const rows = new Map<string, string[]>();
    for (const notes of this.annotations().values()) {
      for (const a of notes) if (a.type === 'tab') rows.set(a.id, fitTabRows(a.text, width));
    }
    return rows;
  });

  protected tabRowsOf(tab: Annotation): string[] {
    return this.tabRows().get(tab.id) ?? [];
  }

  constructor() {
    // Tabs depend on the laid-out page: how wide a block is (its rows are rebuilt
    // to fit) and which column each row landed in (a row that continues in the
    // next column gets "Assolo · segue"). So this runs after each render
    // (afterRenderEffect re-runs when the song or its notes change) and when
    // sizes change (text size, window, columns).
    afterRenderEffect(() => {
      this.shown();
      this.tabRows();
      this.layoutTabs();
    });
    if (typeof ResizeObserver !== 'undefined') {
      const resize = new ResizeObserver(() => this.layoutTabs());
      resize.observe(this.host.nativeElement);
      this.resize = resize;
      inject(DestroyRef).onDestroy(() => resize.disconnect());
    }
  }

  private resize: ResizeObserver | null = null;

  /** The row has a Tab/Assolo under it (it is then laid out so the solo can move to the next column). */
  protected hasTab(notes: Annotation[]): boolean {
    return !this.lyricsOnly() && notes.some((a) => a.type === 'tab');
  }

  private layoutTabs(): void {
    const width = this.measureTabWidth();
    // A new width rebuilds the rows; the next render comes back here to mark them.
    if (width !== null && width !== this.tabWidth()) this.tabWidth.set(width);
    else this.markContinuedTabs();
  }

  /** Characters of tab that fit across a block: its width over the width of one monospace character. */
  private measureTabWidth(): number | null {
    const row = this.host.nativeElement.querySelector<HTMLElement>('.tab-row');
    const pre = row?.querySelector('pre');
    if (!row || !pre || row.clientWidth <= 0) return null;
    const style = getComputedStyle(pre);
    const context = (this.canvas ??= document.createElement('canvas')).getContext('2d');
    if (!context) return null;
    context.font = `${style.fontSize} ${style.fontFamily}`;
    const char = context.measureText('0'.repeat(20)).width / 20;
    return char > 0 ? Math.floor(row.clientWidth / char) - 1 : null;
  }

  private canvas: HTMLCanvasElement | null = null;

  /**
   * Marks the tab rows that start in another column than the row before them.
   * Marking a row only adds a caption on top of it, so it never moves it back:
   * this can't flip back and forth.
   */
  private markContinuedTabs(): void {
    for (const figure of this.host.nativeElement.querySelectorAll<HTMLElement>('figure.tab')) {
      this.resize?.observe(figure); // its size changes with the text size
      const rows = figure.querySelectorAll<HTMLElement>('.tab-row');
      for (let i = 1; i < rows.length; i++) {
        const before = rows[i - 1].getBoundingClientRect();
        const here = rows[i].getBoundingClientRect();
        rows[i].classList.toggle('continued', Math.abs(here.left - before.left) > before.width / 2);
      }
    }
  }

  /** Line `i` is part of the marked intro (not shown in "Solo testo"). */
  protected introAt(lines: SheetLine[], i: number): boolean {
    const line = lines[i];
    return !!line && line.kind !== 'comment' && !!line.intro && !this.lyricsOnly();
  }

  /** How many times line `i` is repeated (0: not a repeated line). Also in "Solo testo": singers repeat too. */
  protected timesAt(lines: SheetLine[], i: number): number {
    const line = lines[i];
    return line && line.kind !== 'comment' ? (line.times ?? 0) : 0;
  }

  /** Lines `i` and `j` are in the same group of repeated lines. */
  protected sameGroup(lines: SheetLine[], i: number, j: number): boolean {
    const times = this.timesAt(lines, i);
    return times > 0 && times === this.timesAt(lines, j);
  }

  protected hasRepeatedLines(lines: SheetLine[]): boolean {
    return lines.some((_, i) => this.timesAt(lines, i) > 0);
  }

  /**
   * Personal chords ("Cadd9 instead of C") by the segment they sit on. A
   * personal chord annotation says which chord of its line it replaces
   * (chordIndex), so we count the chords of the line to find the segment.
   */
  protected readonly personalChords = computed(() => {
    const map = new Map<Segment, string>();
    if (this.lyricsOnly()) return map;
    for (const section of this.sheet().sections) {
      for (const line of section.lines) {
        if (line.kind !== 'lyrics') continue;
        const chords = this.annotationsOf(line.index).filter((a) => a.type === 'chord');
        if (!chords.length) continue;
        const segments = line.words.flatMap((w) => w.segments).filter((s) => s.chord);
        for (const a of chords) {
          const segment = segments[Math.min(a.chordIndex ?? 0, segments.length - 1)];
          if (segment) map.set(segment, a.text);
        }
      }
    }
    return map;
  });

  protected annotationsOf(lineIndex: number): Annotation[] {
    return this.annotations().get(lineIndex) ?? NO_ANNOTATIONS;
  }

  protected highlightClass(notes: Annotation[]): string {
    const highlight = notes.find((a) => a.type === 'highlight');
    return highlight ? `hl hl-${highlight.color ?? 'amber'}` : '';
  }

  protected hasPersonalChord(notes: Annotation[]): boolean {
    return notes.some((a) => a.type === 'chord');
  }

  protected select(lineIndex: number, event?: Event): void {
    // A tap on a chord shows its diagram instead of selecting the line.
    if (this.diagrams() && this.touch && this.chordAt(event?.target ?? null)) return;
    if (this.selectable()) this.lineSelect.emit(lineIndex);
  }

  protected readonly label = sectionLabel;

  private touch = false;

  private chordAt(target: EventTarget | null): HTMLElement | null {
    return target instanceof Element ? (target.closest('.chord') as HTMLElement | null) : null;
  }

  protected onPointerDown(event: PointerEvent): void {
    this.touch = event.pointerType !== 'mouse';
  }

  protected onMouseOver(event: MouseEvent): void {
    if (!this.diagrams() || this.lyricsOnly() || this.touch) return;
    const chord = this.chordAt(event.target);
    if (chord) this.chordHover.emit({ chord: chord.textContent?.trim() ?? '', rect: chord.getBoundingClientRect() });
  }

  protected onMouseOut(event: MouseEvent): void {
    if (!this.diagrams() || this.touch) return;
    if (this.chordAt(event.target) && !this.chordAt(event.relatedTarget)) this.chordHover.emit(null);
  }

  /** On touch screens a tap on a chord shows its diagram (and doesn't select the line). */
  protected onClick(event: MouseEvent): void {
    if (!this.diagrams() || this.lyricsOnly() || !this.touch) return;
    const chord = this.chordAt(event.target);
    if (!chord) return;
    this.chordHover.emit({ chord: chord.textContent?.trim() ?? '', rect: chord.getBoundingClientRect() });
  }

  protected editIntro(): void {
    if (this.selectable()) this.introEdit.emit();
  }
}
