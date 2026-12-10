/**
 * User-visible changes, one small file per change in `changelog/`, written in
 * the same PR as the change (#243). File name `YYYY-MM-DD-short-name.md`, the
 * day the change reached the app; content one line per language:
 *
 *   en: Garmin Connect rides are imported on every refresh.
 *   it: Le uscite di Garmin Connect vengono importate a ogni aggiornamento.
 */
export interface ChangelogEntry {
  /** YYYY-MM-DD */
  date: string;
  id: string;
  en: string;
  it: string;
}

const FILE_NAME = /(?:^|\/)(\d{4}-\d{2}-\d{2})-([a-z0-9-]+)\.md$/;

/** One changelog file; throws with the file name when it does not follow the format. */
export function parseChangelogEntry(path: string, text: string): ChangelogEntry {
  const name = FILE_NAME.exec(path);
  if (!name) throw new Error(`${path}: name must be YYYY-MM-DD-short-name.md`);
  const date = name[1];
  // Round trip: Date rolls 2026-02-31 over to March instead of failing.
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`${path}: invalid date`);
  }
  const lines: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(en|it):\s*(.+)$/.exec(line);
    if (!m) throw new Error(`${path}: every line starts with "en:" or "it:"`);
    if (lines[m[1]]) throw new Error(`${path}: "${m[1]}:" appears twice`);
    lines[m[1]] = m[2];
  }
  if (!lines.en || !lines.it) throw new Error(`${path}: needs an "en:" and an "it:" line`);
  return { date, id: `${date}-${name[2]}`, en: lines.en, it: lines.it };
}

/** All entries, newest first. */
export function parseChangelog(files: Record<string, string>): ChangelogEntry[] {
  return Object.entries(files)
    .map(([path, text]) => parseChangelogEntry(path, text))
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));
}
