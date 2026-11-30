import {
  afterNextRender,
  Injector,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { anchorFor, resolveAll } from '../../core/anchoring';
import { collapseRepeats, mapSheetChords, parseChordPro } from '../../core/chordpro';
import { introView } from '../../core/intro';
import { Annotation, SongIntro, preferSharpsFor } from '../../core/models';
import { actionFor, effectiveKeymap } from '../../core/keymap';
import { choFileName, shareBuiltFile } from '../../core/export';
import { currentPlatform, isIos } from '../../core/platform';
import { numberLabel, readDirective } from '../../core/song-meta';
import { meterFromTime, withSongTempo } from '../../core/metronome';
import { withChordPro } from '../../core/song-import';
import { switchIntroMark } from '../../core/intro-mark';
import { clampTranspose, keyUsesFlats, keyView, transposeChord } from '../../core/transpose';
import { IT } from '../../i18n/it';
import { CAPO_TIP_SNOOZE_MS, sheetChords, suggestCapo } from '../../core/capo';
import { CapoTip } from './capo-tip';
import { AnnotationService } from '../../services/annotation.service';
import { LayoutService } from '../../services/layout.service';
import { LibraryService } from '../../services/library.service';
import { ScreenService } from '../../services/screen.service';
import { RecentService } from '../../services/recent.service';
import { SettingsService } from '../../services/settings.service';
import { SongPrefsService } from '../../services/song-prefs.service';
import { SoloDraftService } from '../../services/solo-draft.service';
import { ToastService } from '../../services/toast.service';
import { FolderService } from '../../services/folder.service';
import { Icon } from '../../ui/icon';
import { Pager } from '../../ui/pager';
import { Swipe } from '../../ui/swipe';
import { Pinch } from '../../ui/pinch';
import { pinchFontScale } from '../../core/gestures';
import { TEXT_SIZE_MAX, TEXT_SIZE_MIN, lyricsPx, stepTextSize } from '../../core/text-size';
import { Popover } from '../../ui/popover';
import { Switch } from '../../ui/switch';
import { BassDiagram } from '../../ui/bass-diagram';
import { ChordDiagram } from '../../ui/chord-diagram';
import { PianoDiagram } from '../../ui/piano-diagram';
import { Metronome, TempoChange } from '../../ui/metronome';
import { AddToSetlist } from './add-to-setlist';
import { SongFolders } from './song-folders';
import { ExportMenu } from './export-menu';
import { AnnotationPanel } from './annotation-panel';
import { IntroPanel } from './intro-panel';
import { sectionLabel } from './section-label';
import { SongSheet } from './song-sheet';

/** From this width up the song is shown in two columns, flipped page by page. */
const WIDE_QUERY = '(min-width: 900px)';

@Component({
  selector: 'app-song-view',
  imports: [RouterLink, Icon, CapoTip, SongSheet, AnnotationPanel, Pager, AddToSetlist, SongFolders, IntroPanel, ExportMenu, Metronome, ChordDiagram, PianoDiagram, BassDiagram, Swipe, Pinch, Popover, Switch],
  templateUrl: './song-view.html',
  styleUrl: './song-view.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'onKeydown($event)',
    // A panel slides over the bottom of the song: the iPhone toolbar steps aside.
    '[class.panel-up]': 'panelOpen() || introOpen()',
  },
})
export class SongView {
  private readonly library = inject(LibraryService);
  private readonly prefsService = inject(SongPrefsService);
  private readonly settings = inject(SettingsService);
  private readonly annotationService = inject(AnnotationService);
  /** "Scrivi assolo" → "Aggiungi a un canto": a solo waiting for the line it goes under. */
  protected readonly soloDraft = inject(SoloDraftService);
  protected readonly soloText = IT.solo;
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  protected readonly layout = inject(LayoutService);
  protected readonly t = IT.song;
  protected readonly nt = IT.notes;
  protected readonly pt = IT.performance;
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly screen = inject(ScreenService);
  protected readonly lt = IT.library;

  /** Bound from the route parameter `canto/:id` (withComponentInputBinding). */
  readonly id = input.required<string>();

  protected readonly song = computed(() => this.library.byId().get(this.id()) ?? null);
  /** Beats per bar from the song's {time: 3/4}, for the metronome. */
  protected readonly meter = computed(() => meterFromTime(readDirective(this.song()?.chordpro ?? '', 'time')));

  /**
   * The metronome's tempo and beat are saved in the song text ({tempo},
   * {time}), so they go with the song when it's shared, exported or synced.
   * An arrow function so the metronome can call it with `this` bound.
   */
  protected readonly saveTempo = (change: TempoChange): void => {
    const song = this.library.byId().get(change.songId);
    if (!song) return;
    const text = withSongTempo(song.chordpro, change.bpm, change.meter);
    if (text !== song.chordpro) void this.library.saveSong(withChordPro(song, text));
  };
  protected readonly label = computed(() => {
    const song = this.song();
    return song ? numberLabel(song) : '';
  });
  /** All versions of this song (123, 123b …); the switcher shows when > 1. */
  private readonly folderService = inject(FolderService);
  protected readonly ft = IT.favorites;
  /** The folder whose own numbers this song uses ('' = the main songbook). */
  protected readonly homeName = computed(() => {
    const home = this.song()?.home;
    return home ? (this.folderService.byId().get(home)?.name ?? '') : '';
  });

  /** ♥: the song (any of its versions) is in Preferiti. */
  protected readonly favorite = computed(() => this.folderService.isFavorite(this.versions().map((v) => v.id)));

  /** ♥ in the app bar: adds the song (all its versions) to Preferiti, or takes it out. */
  protected async toggleFavorite(): Promise<void> {
    const song = this.song();
    if (!song) return;
    const on = !this.favorite();
    await this.folderService.setFavorite(this.versions().map((v) => v.id), on);
    this.toast.show(on ? this.ft.added(song.title) : this.ft.removed(song.title));
  }

  protected readonly versions = computed(() => {
    const song = this.song();
    return song ? this.library.versionsOf(song) : [];
  });

  /** Parsing only re-runs when the song text changes, not on transpose. */
  private readonly parsed = computed(() => {
    const song = this.song();
    return song ? parseChordPro(song.chordpro) : null;
  });

  private readonly prefs = computed(() => this.prefsService.get(this.id()));
  protected readonly transpose = computed(() => this.prefs().transpose);
  /** Until the user changes it, the capo comes from the song's {capo}. */
  protected readonly capo = computed(() =>
    this.prefsService.has(this.id()) ? this.prefs().capo : (this.song()?.capo ?? 0),
  );
  /** Half-page turns in the two-column layout (Impostazioni → Esibizione, on by default). */
  protected readonly halfPage = computed(() => this.settings.settings().halfPageTurn ?? true);
  protected readonly fontScale = computed(
    () => this.prefs().textSize ?? this.defaultFontScale(),
  );
  /** The size from Impostazioni (100 % unless changed there): where "Ripristina" goes back to. */
  private readonly defaultFontScale = computed(() => this.settings.settings().textSize ?? 1);
  protected readonly isDefaultFont = computed(() => this.fontScale() === this.defaultFontScale());
  protected readonly lyricsPx = computed(() => lyricsPx(this.fontScale(), this.layout.phoneScreen));

  protected readonly keys = computed(() =>
    keyView(
      this.song()?.key ?? this.parsed()?.key ?? null,
      this.transpose(),
      this.capo(),
      preferSharpsFor(this.prefs().preferSharps, this.settings.settings().accidentals),
    ),
  );

  protected readonly sheet = computed(() => {
    const parsed = this.parsed();
    if (!parsed) return null;
    const sheet = mapSheetChords(parsed, this.keys().mapChord);
    if (!this.settings.settings().collapseRepeats) return sheet;
    // Setting "Parti ripetute una volta sola": a copy with personal notes stays visible.
    const notes = this.displayAnnotations();
    return collapseRepeats(sheet, (line) => notes.has(line));
  });

  // ── Personal layer ──────────────────────────────────────────────────────

  protected readonly showNotes = computed(() => this.settings.settings().showNotes);
  /** Annotations grouped by the line they belong to in the current text. */
  protected readonly resolved = computed(() => {
    const parsed = this.parsed();
    const annotations = this.annotationService.forSong(this.id());
    return parsed ? resolveAll(annotations, parsed) : { byLine: new Map<number, Annotation[]>(), orphans: [] };
  });
  /** What the sheet shows: personal chords transposed like the song; nothing when notes are hidden. */
  protected readonly displayAnnotations = computed(() => {
    if (!this.showNotes()) return new Map<number, Annotation[]>();
    const mapChord = this.keys().mapChord;
    const map = new Map<number, Annotation[]>();
    for (const [line, list] of this.resolved().byLine) {
      map.set(line, list.map((a) => (a.type === 'chord' ? { ...a, text: mapChord(a.text) } : a)));
    }
    return map;
  });

  protected readonly selectedLine = signal<number | null>(null);
  protected readonly showOrphans = signal(false);
  /** Orphaned annotation waiting for the user to tap its new line. */
  protected readonly relinking = signal<Annotation | null>(null);
  protected readonly panelOpen = computed(
    () =>
      this.showNotes() &&
      !this.relinking() &&
      !this.soloDraft.pending() &&
      (this.selectedLine() !== null || this.showOrphans()),
  );

  // ── Chord diagrams ────────────────────────────────────────────────────────

  protected readonly showDiagrams = computed(() => this.settings.settings().showChordDiagrams);
  protected readonly chordStyle = computed(() => this.settings.settings().chordStyle);
  /** "Solo testo": words only (a device setting; also in the Testo panel). */
  protected readonly lyricsOnly = computed(() => this.settings.settings().lyricsOnly ?? false);
  protected readonly st = IT.settings;

  protected setLyricsOnly(on: boolean): void {
    void this.settings.update({ lyricsOnly: on });
  }
  protected readonly instrument = computed(() => this.settings.settings().instrument ?? 'guitar');
  protected readonly diagram = signal<{ chord: string; left: number; top: number } | null>(null);

  private hideDiagramTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Places the diagram under the chord (above it near the bottom of the
   * screen). Leaving the chord hides it after a moment, unless the pointer
   * moves onto the diagram (to browse the other fingerings).
   */
  protected onChordHover(hover: { chord: string; rect: DOMRect } | null): void {
    clearTimeout(this.hideDiagramTimer);
    if (!hover) {
      this.hideDiagramTimer = setTimeout(() => this.diagram.set(null), 350);
      return;
    }
    const { rect } = hover;
    // The piano diagram is wider and lower than the guitar / bass ones.
    const [width, height] = this.instrument() === 'piano' ? [230, 190] : [150, 216];
    const below = rect.bottom + height + 4 < window.innerHeight;
    this.diagram.set({
      chord: hover.chord,
      left: Math.min(Math.max(8, rect.left - 24), window.innerWidth - width),
      top: below ? rect.bottom + 6 : rect.top - height,
    });
  }

  protected keepDiagram(): void {
    clearTimeout(this.hideDiagramTimer);
  }

  // ── Intro card ────────────────────────────────────────────────────────────

  protected readonly introOpen = signal(false);
  protected readonly storedIntro = computed(() => this.prefs().intro);
  protected readonly intro = computed(() => introView(this.storedIntro(), this.keys().mapChord));
  /** Section names for the "Parte" quick picks. */
  protected readonly sectionNames = computed(() => [
    ...new Set((this.parsed()?.sections ?? []).map(sectionLabel).filter((l): l is string => !!l)),
  ]);

  protected openIntro(): void {
    this.closePanel();
    this.introOpen.set(true);
  }

  protected saveIntro(intro: SongIntro | undefined): void {
    void this.prefsService.update(this.id(), { intro, capo: this.capo() });
    this.introOpen.set(false);
  }

  protected readonly selectedAnchor = computed(() => {
    const parsed = this.parsed();
    const line = this.selectedLine();
    return parsed && line !== null ? anchorFor(parsed, line) : null;
  });
  private readonly selectedSheetLine = computed(() => {
    const line = this.selectedLine();
    return this.sheet()?.sections.flatMap((s) => s.lines).find((l) => l.index === line) ?? null;
  });
  /** Intro mark of the selected line (null: a note, it can't be marked). */
  protected readonly selectedIntro = computed(() => {
    const line = this.selectedSheetLine();
    return !line || line.kind === 'comment' ? null : !!line.intro;
  });

  /** Marks / unmarks the selected line as intro, in the song text (always shared). */
  protected async toggleIntro(): Promise<void> {
    const song = this.song();
    const line = this.selectedLine();
    if (!song || line === null) return;
    const text = switchIntroMark(song.chordpro, line, !!this.settings.settings().collapseRepeats);
    if (text === null) return;
    const wasOn = this.selectedIntro();
    await this.library.saveSong(withChordPro(song, text));
    this.toast.show(wasOn ? this.nt.introOff : this.nt.introOn);
  }

  protected readonly selectedText = computed(() => {
    const line = this.selectedSheetLine();
    if (!line) return '';
    if (line.kind === 'chords') return line.items.map((i) => ('chord' in i ? i.chord : i.text)).join(' ');
    return line.text;
  });
  protected readonly selectedChords = computed(() => {
    const line = this.selectedSheetLine();
    if (line?.kind !== 'lyrics') return [];
    return line.words.flatMap((w) => w.segments).flatMap((s) => (s.chord ? [s.chord] : []));
  });
  protected readonly selectedAnnotations = computed(() => {
    const line = this.selectedLine();
    return line === null ? [] : (this.resolved().byLine.get(line) ?? []);
  });
  protected readonly toDisplay = computed(() => this.keys().mapChord);
  /** Inverse of the displayed transposition: personal chords are stored in the original key. */
  protected readonly toOriginal = computed(() => {
    const keys = this.keys();
    const flats = keyUsesFlats(keys.originalKey);
    return (chord: string) => (keys.shift === 0 ? chord : transposeChord(chord, -keys.shift, flats));
  });

  protected onLineSelect(lineIndex: number): void {
    const relinking = this.relinking();
    const parsed = this.parsed();
    if (relinking && parsed) {
      void this.annotationService.relink(relinking, anchorFor(parsed, lineIndex));
      this.relinking.set(null);
      this.toast.show(this.nt.relinked);
      return;
    }
    const solo = this.soloDraft.pending();
    if (solo && parsed) {
      void this.annotationService.add({
        songId: this.id(),
        anchor: anchorFor(parsed, lineIndex),
        type: 'tab',
        title: solo.title || undefined,
        text: solo.text,
      });
      this.soloDraft.pending.set(null);
      this.toast.show(IT.solo.placed);
      return;
    }
    this.showOrphans.set(false);
    this.introOpen.set(false);
    this.diagram.set(null);
    this.selectedLine.update((current) => (current === lineIndex ? null : lineIndex));
  }

  protected openOrphans(): void {
    this.selectedLine.set(null);
    this.showOrphans.set(true);
  }

  protected startRelink(annotation: Annotation): void {
    this.relinking.set(annotation);
  }

  protected closePanel(): void {
    this.selectedLine.set(null);
    this.showOrphans.set(false);
    this.relinking.set(null);
  }

  protected toggleNotes(): void {
    void this.settings.update({ showNotes: !this.showNotes() });
    this.closePanel();
  }

  protected readonly memo = computed(() => this.prefs().memo ?? '');
  protected readonly memoPreview = computed(() => this.memo().split('\n')[0]);
  private memoTimer: ReturnType<typeof setTimeout> | undefined;

  /** Saved half a second after the last keystroke. */
  protected onMemo(text: string): void {
    clearTimeout(this.memoTimer);
    this.memoTimer = setTimeout(() => {
      void this.prefsService.update(this.id(), { memo: text.trim() ? text : undefined, capo: this.capo() });
    }, 500);
  }

  protected readonly transposeLabel = computed(() => {
    const n = this.transpose();
    return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
  });

  protected changeTranspose(delta: number): void {
    void this.prefsService.update(this.id(), {
      transpose: clampTranspose(this.transpose() + delta),
      capo: this.capo(),
    });
  }

  protected resetTranspose(): void {
    void this.prefsService.update(this.id(), { transpose: 0, capo: this.capo() });
  }

  /**
   * "Capo consigliato" (guitar only): the capo with the easiest shapes for
   * the chords as they sound now (after transposing), when clearly easier.
   */
  protected readonly capoTip = computed(() => {
    const parsed = this.parsed();
    if (!parsed || this.instrument() !== 'guitar') return null;
    if ((this.prefs().capoTipSnoozedUntil ?? 0) > Date.now()) return null;
    const sounding = sheetChords(parsed).map((c) => transposeChord(c, this.transpose(), false));
    return suggestCapo(sounding, this.capo(), this.keys().soundingKey);
  });

  /** "Usa": set the capo, and don't suggest again on this song for a while. */
  protected useCapo(capo: number): void {
    void this.prefsService.update(this.id(), {
      capo,
      transpose: this.transpose(),
      capoTipSnoozedUntil: Date.now() + CAPO_TIP_SNOOZE_MS,
    });
  }

  protected changeCapo(delta: number): void {
    const capo = Math.min(11, Math.max(0, this.capo() + delta));
    void this.prefsService.update(this.id(), { capo, transpose: this.transpose() });
  }

  protected changeFont(delta: number): void {
    void this.prefsService.update(this.id(), { textSize: stepTextSize(this.fontScale(), delta), capo: this.capo() });
  }

  /** "Ripristina": back to the standard size (this song stops having its own). */
  protected resetFont(): void {
    void this.prefsService.update(this.id(), { textSize: undefined, capo: this.capo() });
  }

  protected readonly fontPercent = computed(() => Math.round(this.fontScale() * 100));

  /** Two-finger pinch on the text: the new size, keeping the same place in the song. */
  protected onPinch(ratio: number, scroller?: HTMLElement): void {
    const fontScale = pinchFontScale(this.fontScale(), ratio);
    if (fontScale === this.fontScale()) return;
    const at = scroller && scroller.scrollHeight > scroller.clientHeight ? scroller.scrollTop / scroller.scrollHeight : null;
    void this.prefsService.update(this.id(), { textSize: fontScale, capo: this.capo() });
    // After Angular has re-drawn the text at the new size, scroll back to
    // the same point (the lines are now taller or shorter).
    if (scroller && at !== null) afterNextRender(() => (scroller.scrollTop = at * scroller.scrollHeight), { injector: this.injector });
  }

  /** Per-song spelling after transposing: automatic (global setting), ♯ or ♭. */
  protected readonly accidentalOptions = [
    { value: undefined, label: IT.song.accidentalAuto },
    { value: true, label: '♯' },
    { value: false, label: '♭' },
  ];
  protected readonly songAccidental = computed(() => this.prefs().preferSharps);

  protected setAccidental(value: boolean | undefined): void {
    void this.prefsService.update(this.id(), { preferSharps: value, capo: this.capo() });
  }

  protected readonly fontMin = TEXT_SIZE_MIN;
  protected readonly fontMax = TEXT_SIZE_MAX;
  protected readonly numberLabel = numberLabel;

  // ── Two-column pages ────────────────────────────────────────────────────
  // On wide screens the sheet is laid out in two columns and flipped page by
  // page by the Pager directive (ui/pager.ts) — no scrolling while playing.

  private readonly pager = viewChild(Pager);
  private readonly wideQuery = window.matchMedia(WIDE_QUERY);
  protected readonly wide = signal(this.wideQuery.matches);
  protected readonly columns = computed(() => this.prefs().columns ?? 2);
  protected readonly paged = computed(() => this.wide() && this.columns() === 2);
  /** Everything that changes the layout: the pager measures again when it changes. */
  protected readonly layoutKey = computed(() => [
    this.sheet(),
    this.lyricsPx(),
    this.displayAnnotations(),
    this.memo(),
    this.intro(),
  ]);
  private readonly keymap = computed(() => effectiveKeymap(this.settings.settings().keyboardMap));

  constructor() {
    // "Recenti" in the library: remember each song opened (untracked: only
    // a change of song should re-run this, not what add() reads).
    const recent = inject(RecentService);
    effect(() => {
      const id = this.song()?.id;
      if (id) untracked(() => recent.add(id));
    });

    const onWideChange = (e: MediaQueryListEvent) => this.wide.set(e.matches);
    this.wideQuery.addEventListener('change', onWideChange);
    inject(DestroyRef).onDestroy(() => this.wideQuery.removeEventListener('change', onWideChange));
    // Leaving the song without choosing a line: the solo stays in Scrivi assolo, nothing is added.
    inject(DestroyRef).onDestroy(() => this.soloDraft.pending.set(null));

    // iPhone/iPad app: fetch the PDF code in the background, so "Stampa / PDF"
    // opens the share sheet right away (iOS only allows it shortly after the tap).
    if (this.pdfInsteadOfPrint) {
      effect(() => {
        // Everything the PDF shows: song, transposed sheet, number, key, capo.
        this.song();
        this.sheet();
        this.keys();
        this.capo();
        untracked(() => this.preparePdfs());
      });
    }

    // Opening another song starts again from page 1. `untracked` stops the
    // effect from re-running for the signals used inside it.
    effect(() => {
      this.id();
      untracked(() => {
        this.pager()?.reset();
        this.closePanel();
        this.introOpen.set(false);
        this.toolbarHidden.set(false);
        this.lastTop = 0;
      });
    });
  }

  // ── Print / PDF ───────────────────────────────────────────────────────────

  /**
   * The iPhone/iPad home-screen app can't print (iOS ignores window.print()
   * there; it works in Safari). So there we build a PDF and open the share
   * sheet: Stampa, Salva su File, AirDrop, WhatsApp…
   */
  private readonly pdfInsteadOfPrint = (() => {
    const p = currentPlatform();
    return isIos(p) && p.standalone;
  })();

  protected print(mode: 'chords' | 'lyrics'): void {
    if (this.pdfInsteadOfPrint) {
      this.sharePdf(mode);
      return;
    }
    // Print the clean sheet (.print-sheet). 'lyrics' = words only, for the
    // choir: <html data-print="lyrics"> switches the print CSS (styles.scss).
    const root = document.documentElement;
    if (mode === 'lyrics') root.dataset['print'] = 'lyrics';
    else delete root.dataset['print'];
    window.addEventListener('afterprint', () => delete root.dataset['print'], { once: true });
    // Let the menu close before the print dialog takes a snapshot of the page.
    setTimeout(() => window.print(), 50);
  }

  /**
   * iOS opens the share sheet only right after a tap ("transient user
   * activation"). Building the PDF takes a moment (the first time jsPDF must
   * load too), so both PDFs are made in advance whenever the song or its
   * transposition changes; the tap then just hands the ready file over.
   */
  private readonly readyPdfs = new Map<'chords' | 'lyrics', File>();
  private pdfGeneration = 0;

  /** Called (debounced) when what the PDF shows changes. */
  private preparePdfs(): void {
    const generation = ++this.pdfGeneration;
    this.readyPdfs.clear();
    setTimeout(async () => {
      for (const mode of ['chords', 'lyrics'] as const) {
        if (generation !== this.pdfGeneration) return; // the song changed meanwhile
        try {
          const file = await this.buildPdf(mode);
          if (file && generation === this.pdfGeneration) this.readyPdfs.set(mode, file);
        } catch {
          // Built again on the tap; an error is reported there.
        }
      }
    }, 400);
  }

  private async buildPdf(mode: 'chords' | 'lyrics'): Promise<File | null> {
    const song = this.song();
    const sheet = this.sheet();
    if (!song || !sheet) return null;
    const meta = [this.label() ? `N. ${this.label()}` : '', sheet.subtitle ?? ''];
    if (mode === 'chords') {
      const key = this.keys().shapeKey;
      meta.push(key ? `${this.t.key} ${key}` : '', this.capo() > 0 ? this.t.capo(this.capo()) : '', song.tempo ? this.t.tempo(song.tempo) : '');
    }
    const base = choFileName(song).replace(/\.cho$/, '');
    const fileName = `${base}${mode === 'lyrics' ? ` (${IT.exportMenu.pdfLyricsSuffix})` : ''}.pdf`;
    const { songPdfFile } = await import('./song-pdf-render');
    return songPdfFile(
      sheet,
      { mode, title: song.title, meta: meta.filter(Boolean), label: sectionLabel, repeat: `(${this.t.sections.repeat})`, times: this.t.sections.times },
      fileName,
    );
  }

  private sharePdf(mode: 'chords' | 'lyrics'): void {
    const ready = this.readyPdfs.get(mode);
    // Ready: share straight away, still inside the tap.
    if (ready) {
      void this.shareFile(ready);
      return;
    }
    // Not ready yet (just opened / just transposed): build it, then try.
    void this.buildPdf(mode)
      .then((file) => file && this.shareFile(file))
      .catch(() => this.toast.show(IT.exportMenu.pdfError));
  }

  /**
   * If iOS refuses because the tap is "too old" (NotAllowedError), offer a
   * button: tapping it is a new tap, and the file is ready by then.
   */
  private async shareFile(file: File): Promise<void> {
    const et = IT.exportMenu;
    await shareBuiltFile(
      file,
      (share) => this.toast.show(et.pdfReady, 0, { label: et.pdfShare, run: share }),
      () => this.toast.show(et.pdfError),
    );
  }

  // ── iPhone: toolbar slides away while reading (like Safari) ───────────────

  /**
   * The bottom toolbar is hidden while scrolling down the song and back on a
   * scroll up, at the top and at the end. It moves with a CSS transform over
   * the song (position: fixed), so the text never moves when it shows/hides.
   */
  protected readonly toolbarHidden = signal(false);
  private lastTop = 0;
  /** scrollTop where the current scroll direction started. */
  private turnTop = 0;
  private direction = 0;

  protected onSheetScroll(el: HTMLElement): void {
    if (!this.layout.phone()) return;
    const top = el.scrollTop;
    const end = el.scrollHeight - el.clientHeight;
    const delta = top - this.lastTop;
    if (delta && Math.sign(delta) !== this.direction) {
      this.direction = Math.sign(delta);
      this.turnTop = this.lastTop;
    }
    this.lastTop = top;
    // At the top, and at the end of the song (incl. the iOS bounce): visible.
    if (top <= 10 || top >= end - 4) {
      this.turnTop = Math.min(Math.max(top, 0), end);
      this.toolbarHidden.set(false);
      return;
    }
    // A small travel in one direction, not a single jittery event.
    if (top - this.turnTop > 30) this.toolbarHidden.set(true);
    else if (this.turnTop - top > 30) this.toolbarHidden.set(false);
  }

  /** Next/previous page with the configured keys (Space, PageDown, →… by default; pedals too). */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && (this.panelOpen() || this.relinking() || this.introOpen())) {
      this.closePanel();
      this.introOpen.set(false);
      return;
    }
    const pager = this.pager();
    if (!this.paged() || !pager || isTyping(event.target)) return;
    if (event.key === ' ' && isClickable(event.target)) return; // Space presses the button
    const action = actionFor(this.keymap(), event.key);
    if (action === 'next' || action === 'prev') {
      event.preventDefault();
      if (action === 'next') pager.next();
      else pager.prev();
    }
  }

  /** Full screen must be requested inside the click itself (a browser rule). */
  /**
   * iPhone back arrow: to the library, unless the song was opened from a
   * setlist (`canGoBack` in the history state) — then back to that setlist.
   */
  protected back(): void {
    if ((history.state as { canGoBack?: boolean } | null)?.canGoBack) this.location.back();
    else void this.router.navigate(['/']);
  }

  protected perform(): void {
    // Inside the tap: Safari grants the "keep the screen on" lock only now.
    void this.screen.keepAwake();
    void this.screen.enterFullscreen();
    void this.router.navigate(['/canto', this.id(), 'esibizione'], { state: { canGoBack: true } });
  }

  protected setColumns(columns: 1 | 2): void {
    void this.prefsService.update(this.id(), { columns, capo: this.capo() });
  }
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

function isClickable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && ['BUTTON', 'A'].includes(target.tagName);
}
