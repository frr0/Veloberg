// Builds docs/it/index.html, the Italian landing page, from docs/index.html and
// the strings in docs/i18n/it.json, so search engines get Italian text without
// JavaScript (#236). GitHub Pages serves docs/ as it is: run this after changing
// either file and commit the result. A unit test fails when the two drift.
//
//   node scripts/landing-it.mjs           write docs/it/index.html
//   node scripts/landing-it.mjs --check   exit 1 if it is out of date
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EN_PATH = resolve(ROOT, 'docs/index.html');
export const IT_STRINGS_PATH = resolve(ROOT, 'docs/i18n/it.json');
export const IT_PATH = resolve(ROOT, 'docs/it/index.html');

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Replaces the inner HTML of every element with data-i18n="key". */
function translateElements(html, strings) {
  const missing = [];
  let out = '';
  let pos = 0;
  const open = /<([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>/g;
  let m;
  while ((m = open.exec(html))) {
    const [tag, name, key] = m;
    const start = m.index + tag.length;
    // Find the matching close tag, counting nested elements of the same name.
    const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
    re.lastIndex = start;
    let depth = 1;
    let end = -1;
    let close;
    while ((close = re.exec(html))) {
      if (close[0].endsWith('/>')) continue;
      depth += close[1] ? -1 : 1;
      if (depth === 0) {
        end = close.index;
        break;
      }
    }
    if (end < 0) throw new Error(`No closing </${name}> for data-i18n="${key}"`);
    if (!(key in strings)) missing.push(key);
    out += html.slice(pos, start) + (strings[key] ?? html.slice(start, end));
    pos = end;
    open.lastIndex = end;
  }
  if (missing.length) throw new Error(`Missing Italian strings: ${missing.join(', ')}`);
  return out + html.slice(pos);
}

/** Replaces aria-label on every tag that names its string in data-i18n-aria-label="key". */
function translateAriaLabels(html, strings) {
  return html.replace(/<[a-zA-Z][^>]*\bdata-i18n-aria-label="([^"]+)"[^>]*>/g, (tag, key) => {
    if (!(key in strings)) throw new Error(`Missing Italian strings: ${key}`);
    return tag.replace(/(\saria-label=")[^"]*(")/, (_, open, close) => open + escapeAttr(strings[key]) + close);
  });
}

/** The Italian page for the English one: same markup, Italian text, paths one level down. */
export function buildItalianLanding(enHtml, strings) {
  let html = translateElements(enHtml, strings);
  html = translateAriaLabels(html, strings);
  html = html.replace('<html lang="en">', '<html lang="it">');
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${strings.title}</title>`);
  html = html.replace(
    /(<meta\s+name="description"\s+content=")[^"]*(")/,
    `$1${escapeAttr(strings.description)}$2`
  );
  html = html.replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${escapeAttr(strings.title)}$2`);
  html = html.replace(
    /(<meta\s+property="og:description"\s+content=")[^"]*(")/,
    `$1${escapeAttr(strings.description)}$2`
  );
  html = html.replace(/(<meta property="og:url" content=")[^"]*(")/, '$1https://veloberg.cc/it/$2');
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/, '$1https://veloberg.cc/it/$2');
  // The language switch marks Italian as the current page.
  html = html.replace(' data-lang="en" aria-current="page">', ' data-lang="en">');
  html = html.replace(' data-lang="it">', ' data-lang="it" aria-current="page">');
  // Relative files live one level up.
  html = html.replace(/\b(href|src|poster)="(?![a-z]+:|#|\/)([^"]+)"/g, '$1="../$2"');
  html = html.replace(/\bsrcset="([^"]+)"/g, (_, set) =>
    `srcset="${set
      .split(',')
      .map((part) => part.trim().replace(/^(?![a-z]+:|\/)/, '../'))
      .join(', ')}"`
  );
  // The web app opens in Italian.
  html = html.replace(/href="(https:\/\/app\.veloberg\.cc\/[^"#]*)"/g, (_, url) => {
    const u = new URL(url.replace(/&amp;/g, '&'));
    u.searchParams.set('lang', 'it');
    return `href="${u.toString().replace(/&/g, '&amp;')}"`;
  });
  return html;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const html = buildItalianLanding(readFileSync(EN_PATH, 'utf8'), JSON.parse(readFileSync(IT_STRINGS_PATH, 'utf8')));
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(IT_PATH, 'utf8');
    } catch {
      /* missing */
    }
    if (current !== html) {
      console.error('docs/it/index.html is out of date: run node scripts/landing-it.mjs');
      process.exit(1);
    }
  } else {
    mkdirSync(dirname(IT_PATH), { recursive: true });
    writeFileSync(IT_PATH, html);
  }
}
