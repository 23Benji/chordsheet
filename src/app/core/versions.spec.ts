import { collapseVersions, groupVersions, mainVersion, numberKey } from './versions';

const s = (id: string, number: number | null, suffix = '', home?: string) => ({ id, number, suffix, ...(home ? { home } : {}) });

describe('versions', () => {
  const songs = [s('123c', 123, 'c'), s('1', 1), s('123', 123), s('x', null), s('123b', 123, 'b'), s('y', null)];

  it('groups by number, sorted by suffix, ignoring songs without number', () => {
    const groups = groupVersions(songs);
    expect(groups.get('#123')!.map((v) => v.id)).toEqual(['123', '123b', '123c']);
    expect(groups.get('#1')!.map((v) => v.id)).toEqual(['1']);
    expect(groups.size).toBe(2);
  });

  it('collapses to the first occurrence per number, keeping order', () => {
    expect(collapseVersions(songs).map((v) => v.id)).toEqual(['123c', '1', 'x', 'y']);
  });

  it('picks the version without suffix as main', () => {
    expect(mainVersion([s('b', 4, 'b'), s('a', 4)]).id).toBe('a');
    expect(mainVersion([s('c', 5, 'c'), s('b', 5, 'b')]).id).toBe('c');
  });

  it('a number in a folder\'s own numbering is another song, never a version', () => {
    const mixed = [s('main12', 12), s('gio12', 12, '', 'giovani'), s('gio12b', 12, 'b', 'giovani'), s('main12b', 12, 'b')];
    const groups = groupVersions(mixed);
    expect(groups.get('#12')!.map((v) => v.id)).toEqual(['main12', 'main12b']);
    expect(groups.get('giovani#12')!.map((v) => v.id)).toEqual(['gio12', 'gio12b']);
    expect(collapseVersions(mixed).map((v) => v.id)).toEqual(['main12', 'gio12']);
    expect(numberKey({ number: 12 })).toBe('#12');
    expect(numberKey({ number: null, home: 'giovani' })).toBeNull();
  });
});
