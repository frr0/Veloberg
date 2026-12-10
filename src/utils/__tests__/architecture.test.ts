import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Module paths a file imports (static, dynamic and re-exports). */
function importsOf(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) found.push(m[1]);
  return found;
}

describe('architecture', () => {
  it('finds static, dynamic and re-export imports', () => {
    const src = `import { a } from '../services/supabase/database';
import('../services/supabase/client');
export { b } from "./x";
import './side-effect';`;
    expect(importsOf(src)).toEqual(['../services/supabase/database', '../services/supabase/client', './x', './side-effect']);
  });

  it('components never import services/supabase: data access goes through services and hooks', () => {
    const offenders = sourceFiles(resolve(root, 'src/components')).flatMap((file) =>
      importsOf(readFileSync(file, 'utf8'))
        .filter((path) => /(^|\/)services\/supabase(\/|$)/.test(path))
        .map((path) => `${relative(root, file)} -> ${path}`)
    );
    expect(offenders).toEqual([]);
  });
});
