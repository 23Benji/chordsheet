import { describe, expect, it } from 'vitest';
import { addDigit, songsForNumber, startsNumberJump } from './number-jump';

const song = (id: string, number: number | null, suffix = '', home?: string) => ({ id, number, suffix, ...(home ? { home } : {}) });
const songs = [song('a', 12), song('b', 123, 'b'), song('c', 123), song('d', 7, 'b'), song('e', null)];
const ids = (list: { id: string }[]) => list.map((s) => s.id);
const folder = (id: string, songIds: string[]) => ({ id, name: id, songIds, createdAt: 0, updatedAt: 0 });

describe('addDigit', () => {
  it('adds digits up to four', () => {
    expect(addDigit('', '1')).toBe('1');
    expect(addDigit('12', '3')).toBe('123');
    expect(addDigit('1234', '5')).toBe('1234');
  });

  it('ignores other keys and a leading zero', () => {
    expect(addDigit('', 'a')).toBeNull();
    expect(addDigit('1', 'Enter')).toBeNull();
    expect(addDigit('', '0')).toBeNull();
    expect(addDigit('1', '0')).toBe('10');
  });
});

describe('songsForNumber', () => {
  it('finds the main version', () => {
    expect(ids(songsForNumber(songs, '123'))).toEqual(['c']);
    expect(ids(songsForNumber(songs, '12'))).toEqual(['a']);
  });

  it('takes the first version when there is no plain one', () => {
    expect(ids(songsForNumber(songs, '7'))).toEqual(['d']);
  });

  it('is empty for unknown numbers or nothing typed', () => {
    expect(songsForNumber(songs, '999')).toEqual([]);
    expect(songsForNumber(songs, '')).toEqual([]);
  });

  describe('numbers per folder', () => {
    // Main songbook 12; Giovani numbers its own 12 (and 12b); Natale holds the main 12.
    const library = [song('m12', 12), song('g12', 12, '', 'giovani'), song('g12b', 12, 'b', 'giovani'), song('m5', 5), song('x', 3, '', 'miei')];
    const giovani = folder('giovani', ['g12', 'g12b']);
    const natale = folder('natale', ['m12']);

    it('"Tutti i canti": every 12, the main songbook first', () => {
      expect(ids(songsForNumber(library, '12'))).toEqual(['m12', 'g12']);
    });

    it('in a folder with its own numbers: always its own song', () => {
      expect(ids(songsForNumber(library, '12', giovani))).toEqual(['g12']);
    });

    it('in a folder without its own 12: the 12 filed there, else any 12', () => {
      expect(ids(songsForNumber(library, '12', natale))).toEqual(['m12']);
      expect(ids(songsForNumber(library, '5', giovani))).toEqual(['m5']);
      expect(ids(songsForNumber(library, '3', natale))).toEqual(['x']);
    });
  });
});

describe('startsNumberJump', () => {
  const base = { key: '4', modifier: false, typing: false, dialogOpen: false, url: '/' };

  it('starts on a digit in the library, a song, setlists', () => {
    expect(startsNumberJump(base)).toBe(true);
    expect(startsNumberJump({ ...base, url: '/canto/abc' })).toBe(true);
    expect(startsNumberJump({ ...base, url: '/scalette/xyz' })).toBe(true);
  });

  it('not while typing, with a modifier, over a dialog, or for other keys', () => {
    expect(startsNumberJump({ ...base, typing: true })).toBe(false);
    expect(startsNumberJump({ ...base, modifier: true })).toBe(false);
    expect(startsNumberJump({ ...base, dialogOpen: true })).toBe(false);
    expect(startsNumberJump({ ...base, key: 's' })).toBe(false);
    expect(startsNumberJump({ ...base, key: '0' })).toBe(false);
  });

  it('not in the editor or in presentation mode', () => {
    expect(startsNumberJump({ ...base, url: '/nuovo' })).toBe(false);
    expect(startsNumberJump({ ...base, url: '/canto/abc/modifica' })).toBe(false);
    expect(startsNumberJump({ ...base, url: '/canto/abc/modifica?from=x' })).toBe(false);
    expect(startsNumberJump({ ...base, url: '/canto/abc/esibizione' })).toBe(false);
  });
});
