import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript build script, no type declarations
import { EN_PATH, IT_PATH, IT_STRINGS_PATH, buildItalianLanding } from '../../../scripts/landing-it.mjs';

const en = readFileSync(EN_PATH, 'utf8');
const strings = JSON.parse(readFileSync(IT_STRINGS_PATH, 'utf8')) as Record<string, string>;

describe('Italian landing page (docs/it/index.html)', () => {
  it('is up to date with docs/index.html and docs/i18n/it.json', () => {
    // If this fails: node scripts/landing-it.mjs, then commit docs/it/index.html.
    expect(readFileSync(IT_PATH, 'utf8')).toBe(buildItalianLanding(en, strings));
  });

  it('is Italian without JavaScript, with reciprocal hreflang and its own canonical URL', () => {
    const it = buildItalianLanding(en, strings);
    expect(it).toContain('<html lang="it">');
    expect(it).toContain(`<title>${strings.title}</title>`);
    expect(it).toContain('<link rel="canonical" href="https://veloberg.cc/it/" />');
    for (const page of [en, it]) {
      expect(page).toContain('<link rel="alternate" hreflang="en" href="https://veloberg.cc/" />');
      expect(page).toContain('<link rel="alternate" hreflang="it" href="https://veloberg.cc/it/" />');
      expect(page).toContain('<link rel="alternate" hreflang="x-default" href="https://veloberg.cc/" />');
    }
    expect(it).toContain(`data-i18n="nav.login">${strings['nav.login']}</a>`);
    expect(it).toContain('href="../css/style.css');
    expect(it).not.toMatch(/(href|src|srcset)="(?!\.\.\/|[a-z]+:|#|\/)/);
  });

  it('points the hero video, its poster and its label at the right files and language', () => {
    const it = buildItalianLanding(en, strings);
    expect(it).toContain('poster="../screenshots/web-today.webp"');
    expect(it).toContain('<source src="../media/hero.mp4" type="video/mp4" />');
    expect(it).toContain(`aria-label="${strings['video.label']}"`);
    expect(it).not.toMatch(/poster="(?!\.\.\/|[a-z]+:|\/)/);
  });

  it('has an Italian string for every translated element of the English page', () => {
    const keys = [...en.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(100);
    expect(keys.filter((k) => !(k in strings))).toEqual([]);
  });
});
