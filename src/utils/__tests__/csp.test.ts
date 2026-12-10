import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMAGE_HOSTS, PREVIEW_SUPABASE_HOST, SUPABASE_HOST, contentSecurityPolicy } from '../../../csp';

const root = resolve(__dirname, '../../..');

describe('Content Security Policy', () => {
  it('is the same in public/_headers and in csp.ts', () => {
    const headers = readFileSync(resolve(root, 'public/_headers'), 'utf8');
    const line = headers.split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'));
    expect(line?.split('Content-Security-Policy:')[1].trim()).toBe(contentSecurityPolicy('header'));
  });

  it('never allows inline or evaluated scripts, on the web or in the phone apps', () => {
    for (const policy of [contentSecurityPolicy('header'), contentSecurityPolicy('meta')]) {
      const script = policy.split('; ').find((d) => d.startsWith('script-src'))!;
      expect(script).toBe("script-src 'self'");
      expect(policy).toContain("object-src 'none'");
    }
  });

  it('lets the phone apps reach the Worker API', () => {
    expect(contentSecurityPolicy('meta', 'https://api.example')).toContain('https://api.example');
    expect(contentSecurityPolicy('meta')).not.toContain('frame-ancestors');
  });

  it('loads images only from the hosts the app uses, never from any https host', () => {
    for (const policy of [contentSecurityPolicy('header'), contentSecurityPolicy('meta')]) {
      const img = policy.split('; ').find((d) => d.startsWith('img-src'))!.split(' ');
      expect(img).not.toContain('https:');
      expect(img).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:', ...IMAGE_HOSTS]));
    }
  });

  it('allows every map tile host used by the activity map', () => {
    const map = readFileSync(resolve(root, 'src/components/ActivityMap.tsx'), 'utf8');
    const tileHosts = [...map.matchAll(/url: '(https:\/\/[^/]+)\//g)].map((m) => m[1]);
    expect(tileHosts.length).toBeGreaterThan(0);
    for (const host of tileHosts) expect(IMAGE_HOSTS).toContain(host);
  });

  it('reaches only the production and preview Supabase projects', () => {
    const connect = contentSecurityPolicy('header').split('; ').find((d) => d.startsWith('connect-src'))!.split(' ');
    const supabase = connect.filter((src) => src.includes('supabase.co'));
    expect(supabase.sort()).toEqual(
      [SUPABASE_HOST, PREVIEW_SUPABASE_HOST].flatMap((h) => [`https://${h}`, `wss://${h}`]).sort()
    );
  });
});
