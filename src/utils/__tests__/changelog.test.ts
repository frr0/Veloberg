import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseChangelog, parseChangelogEntry } from '../changelog';

const DIR = resolve(__dirname, '../../../changelog');

describe('parseChangelogEntry', () => {
  it('reads the date from the name and one line per language', () => {
    expect(parseChangelogEntry('/changelog/2026-12-10-garmin.md', 'en: Garmin rides.\nit: Uscite Garmin.\n')).toEqual({
      date: '2026-12-10',
      id: '2026-12-10-garmin',
      en: 'Garmin rides.',
      it: 'Uscite Garmin.',
    });
  });

  it('refuses a bad name, a missing language, a repeated one or a stray line', () => {
    expect(() => parseChangelogEntry('/changelog/garmin.md', 'en: a\nit: b')).toThrow('YYYY-MM-DD');
    expect(() => parseChangelogEntry('/changelog/2026-02-31-x.md', 'en: a\nit: b')).toThrow('invalid date');
    expect(() => parseChangelogEntry('/changelog/2026-12-10-x.md', 'en: a')).toThrow('"it:"');
    expect(() => parseChangelogEntry('/changelog/2026-12-10-x.md', 'en: a\nen: b\nit: c')).toThrow('twice');
    expect(() => parseChangelogEntry('/changelog/2026-12-10-x.md', 'en: a\nit: b\nfr: c')).toThrow('starts with');
  });
});

describe('parseChangelog', () => {
  it('sorts newest first, by name within a day', () => {
    const list = parseChangelog({
      '/changelog/2026-12-01-b.md': 'en: b\nit: b',
      '/changelog/2026-12-10-z.md': 'en: z\nit: z',
      '/changelog/2026-12-01-a.md': 'en: a\nit: a',
    });
    expect(list.map((e) => e.id)).toEqual(['2026-12-10-z', '2026-12-01-a', '2026-12-01-b']);
  });

  it('accepts every file in changelog/', () => {
    const files = Object.fromEntries(
      readdirSync(DIR)
        .filter((f) => /^\d/.test(f))
        .map((f) => [`/changelog/${f}`, readFileSync(resolve(DIR, f), 'utf8')])
    );
    expect(Object.keys(files).length).toBeGreaterThan(0);
    expect(() => parseChangelog(files)).not.toThrow();
    // Anything else in the folder would be skipped silently by the app.
    expect(readdirSync(DIR).filter((f) => !/^\d/.test(f))).toEqual(['README.md']);
  });
});
