import { parseChangelog, type ChangelogEntry } from '../utils/changelog';

// Read at build time: the files are small and ship inside the bundle.
const files = import.meta.glob('/changelog/[0-9]*.md', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

let entries: ChangelogEntry[] | null = null;

/** User-visible changes, newest first. */
export function changelogEntries(): ChangelogEntry[] {
  entries ??= parseChangelog(files);
  return entries;
}
