/**
 * The `activities.csv` of a Strava archive: one row per activity, with the
 * Strava activity id and the file of the original recording.
 */

/** Rows of a CSV text (RFC 4180: quoted fields may hold commas, quotes and line breaks). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((value) => value.trim() !== ''));
}

export interface ArchiveActivity {
  /** Strava activity id. */
  id: string;
  /** Path of the recording inside the archive, e.g. `activities/12345.fit.gz`. */
  file: string;
  /** Third column: the activity name. */
  name?: string;
  /** Fourth column: the activity type, in the language of the Strava account. */
  type?: string;
}

/**
 * The activities that have a recording. The column names follow the language
 * of the Strava account, so the columns are found by their content: the
 * activity id is the first column, the file the one holding `activities/...`.
 */
export function archiveActivities(csvText: string): ArchiveActivity[] {
  const rows = parseCsv(csvText.replace(/^﻿/, ''));
  if (rows.length < 2) return [];
  const body = rows.slice(1);
  const width = Math.max(...body.map((r) => r.length));
  let fileCol = -1;
  for (let col = 0; col < width && fileCol < 0; col++) {
    if (body.some((r) => /^activities\//i.test((r[col] ?? '').trim()))) fileCol = col;
  }
  if (fileCol < 0) return [];
  const out: ArchiveActivity[] = [];
  for (const r of body) {
    const id = (r[0] ?? '').trim();
    const file = (r[fileCol] ?? '').trim();
    if (/^\d{1,20}$/.test(id) && file) {
      out.push({ id, file, name: r[2]?.trim() || undefined, type: r[3]?.trim() || undefined });
    }
  }
  return out;
}
