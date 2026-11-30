import { describe, expect, it } from 'vitest';
import { TabItem, addBar, addNote, addTechnique, sanitizeItems, setCell, fitTabRows, tabBlocks, tabRowLines, tabRows, tabText } from './tab-writer';

/** Builds a solo from taps: [string, fret] pairs, 'h' / '|' marks. */
function solo(...steps: (readonly [number, number] | 'h' | 'p' | '/' | 'b' | '|')[]): TabItem[] {
  let items: TabItem[] = [];
  for (const step of steps) {
    if (step === '|') items = addBar(items);
    else if (typeof step === 'string') items = addTechnique(items, step);
    else items = addNote(items, step[0], step[1]);
  }
  return items;
}

describe('tabText', () => {
  it('writes six lines, high e on top, a dash after each note', () => {
    expect(tabText(solo([3, 2], [4, 1], [5, 0]))).toBe(
      ['e|-----0-|', 'B|---1---|', 'G|-2-----|', 'D|-------|', 'A|-------|', 'E|-------|'].join('\n'),
    );
  });

  it('puts techniques between notes without dashes ("5h7")', () => {
    const text = tabText(solo([5, 5], 'h', [5, 7], 'p', [5, 5], '/', [5, 9]));
    expect(text.split('\n')[0]).toBe('e|-5h7p5/9-|');
    expect(text.split('\n')[1]).toBe('B|---------|');
  });

  it('keeps columns aligned with two-digit frets', () => {
    const lines = tabText(solo([5, 10], [4, 3])).split('\n');
    expect(lines[0]).toBe('e|-10---|');
    expect(lines[1]).toBe('B|----3-|');
    expect(new Set(lines.map((l) => l.length)).size).toBe(1);
  });

  it('writes bar lines', () => {
    expect(tabText(solo([5, 0], '|', [5, 2])).split('\n')[0]).toBe('e|-0-|-2-|');
  });

  it('a bar at the end closes the row once', () => {
    const lines = tabText(solo([5, 0], '|', [5, 2], '|')).split('\n');
    expect(lines[0]).toBe('e|-0-|-2-|');
    expect(lines[5]).toBe('E|---|---|');
  });

  it('notes played together share a column', () => {
    let items = addNote([], 4, 3);
    items = addNote(items, 5, 3, true);
    const lines = tabText(items).split('\n');
    expect(lines[0]).toBe('e|-3-|');
    expect(lines[1]).toBe('B|-3-|');
  });

  it('is empty without notes', () => {
    expect(tabText([])).toBe('');
    expect(tabText(addBar([]))).toBe('');
  });

  it('wraps a long solo after a bar line, rows separated by an empty line', () => {
    const steps: ([number, number] | '|')[] = [];
    for (let bar = 0; bar < 6; bar++) {
      for (let n = 0; n < 4; n++) steps.push([5, 10 + n]);
      steps.push('|');
    }
    const items = solo(...steps);
    const rows = tabRows(items, 30);
    expect(rows.length).toBeGreaterThan(1);
    const text = tabText(items, 30);
    const blocks = text.split('\n\n');
    expect(blocks.length).toBe(rows.length);
    for (const block of blocks) expect(block.split('\n')).toHaveLength(6);
    // Never breaks in the middle of a bar: every row but the last ends on a bar's last note.
    expect(blocks[0].split('\n')[0].endsWith('-|')).toBe(true);
  });
});

describe('editing', () => {
  it('"together" toggles a fret in the last column', () => {
    let items = addNote([], 4, 3);
    items = addNote(items, 4, 3, true);
    expect(items).toEqual([]);
  });

  it('a technique needs a note just before it', () => {
    expect(addTechnique([], 'h')).toEqual([]);
    const items = solo([5, 5], '|');
    expect(addTechnique(items, 'h')).toEqual(items);
  });

  it('a technique goes on the highest string of the last column', () => {
    let items = addNote([], 2, 2);
    items = addNote(items, 4, 3, true);
    expect(addTechnique(items, 'b').at(-1)).toEqual({ kind: 'tech', mark: 'b', string: 4 });
  });

  it('no bar at the start or twice', () => {
    expect(addBar([])).toEqual([]);
    expect(addBar(solo([5, 0], '|'))).toHaveLength(2);
  });

  it('setCell writes, starts a new column, clears', () => {
    let items = setCell([], 0, 5, 3);
    expect(tabText(items).split('\n')[0]).toBe('e|-3-|');
    items = setCell(items, 1, 4, 5);
    expect(items).toHaveLength(2);
    items = setCell(items, 0, 5, 7);
    expect(tabText(items).split('\n')[0]).toBe('e|-7---|');
    items = setCell(items, 0, 5, null);
    expect(items).toHaveLength(1);
    expect(setCell(items, 5, 0, null)).toEqual(items);
  });

  it('clearing a note removes a dangling technique before it', () => {
    let items = solo([5, 5], 'h', [5, 7]);
    items = setCell(items, 2, 5, null);
    expect(items).toEqual(solo([5, 5]));
  });
});

describe('sanitizeItems', () => {
  it('keeps good items and drops broken ones', () => {
    const good = solo([5, 5], 'h', [5, 7], '|');
    expect(sanitizeItems(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(sanitizeItems('nope')).toEqual([]);
    expect(sanitizeItems([{ kind: 'note', frets: [1, 2] }, { kind: 'tech', mark: 'x', string: 1 }, null])).toEqual([]);
  });
});

describe('tabBlocks', () => {
  it('splits a solo into its rows at empty lines', () => {
    expect(tabBlocks('e|-0-|\nB|-1-|\n\ne|-2-|\nB|-3-|')).toEqual(['e|-0-|\nB|-1-|', 'e|-2-|\nB|-3-|']);
  });

  it('keeps a row whole and its leading spaces (hand-written tabs line up with them)', () => {
    expect(tabBlocks('  e|-0-|\n  B|-1-|')).toEqual(['  e|-0-|\n  B|-1-|']);
  });

  it('ignores extra empty lines, spaces on empty lines and Windows line ends', () => {
    expect(tabBlocks('\n\na\r\nb\r\n \r\n\r\nc\n\n')).toEqual(['a\nb', 'c']);
  });

  it('nothing for an empty text', () => {
    expect(tabBlocks('  \n ')).toEqual([]);
  });

  it('a solo from the writer comes back as its rows', () => {
    const items = solo([5, 0], '|', [5, 1], '|', [5, 2], '|', [5, 3], '|', [5, 5], '|', [5, 7], '|', [5, 8], '|', [5, 10], '|', [5, 12], '|', [5, 10], '|', [5, 8]);
    expect(tabRows(items).length).toBeGreaterThan(1);
    expect(tabBlocks(tabText(items))).toEqual(tabRows(items).map((row) => tabRowLines(row).join('\n')));
  });
});

describe('fitTabRows', () => {
  const twoRows = ['e|-5-|-7-|', 'B|---|---|', '', 'e|-8-|-5-|', 'B|---|-6-|'].join('\n');

  it('joins rows when the column is wide', () => {
    expect(fitTabRows(twoRows, 40)).toEqual(['e|-5-|-7-|-8-|-5-|\nB|---|---|---|-6-|']);
  });

  it('breaks between bars when the column is narrow, never inside one', () => {
    const solo = ['e|-5-7-|-8-|-10-|', 'B|-----|---|----|'].join('\n');
    expect(fitTabRows(solo, 16)).toEqual(['e|-5-7-|-8-|\nB|-----|---|', 'e|-10-|\nB|----|']);
  });

  it('a bar wider than the column gets a row of its own', () => {
    const wide = ['e|-5-7-8-10-12-10-8-7-|-5-|', `B|${'-'.repeat(20)}|---|`].join('\n');
    expect(fitTabRows(wide, 16)).toEqual([`e|-5-7-8-10-12-10-8-7-|\nB|${'-'.repeat(20)}|`, 'e|-5-|\nB|---|']);
  });

  it('keeps a solo from the writer the same, just in rows of another width', () => {
    const items = solo([5, 0], '|', [5, 1], '|', [5, 2], '|', [5, 3], '|', [5, 5], '|', [5, 7], '|', [5, 8], '|', [5, 10], '|', [5, 12], '|', [5, 10], '|', [5, 8]);
    const strip = (rows: string[]) => {
      const lines = rows.map((r) => r.split('\n'));
      return lines[0].map((_, s) => lines.map((l) => l[s].slice(2)).join(''));
    };
    for (const width of [24, 40, 60, 200]) {
      const rows = fitTabRows(tabText(items), width);
      expect(strip(rows)).toEqual(strip(tabBlocks(tabText(items))));
      for (const row of rows) for (const line of row.split('\n')) expect(line.length).toBeLessThanOrEqual(width);
    }
    expect(fitTabRows(tabText(items), 200)).toHaveLength(1);
  });

  it('leaves hand-written tabs and text as they are', () => {
    const odd = 'e|--0--1\nB|--1--|';
    expect(fitTabRows(odd, 10)).toEqual([odd]);
    expect(fitTabRows('Arpeggio lento\n\nG D Em C', 10)).toEqual(['Arpeggio lento', 'G D Em C']);
  });

  it('without a width (not measured yet) the rows stay as written', () => {
    expect(fitTabRows(twoRows, null)).toEqual(tabBlocks(twoRows));
  });
});
