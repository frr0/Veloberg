import { afterEach, describe, expect, it, vi } from 'vitest';

// theme.ts reads the saved choice and applies the theme when it is imported, so
// every test loads a fresh copy of the module after stubbing the browser globals.

const STORAGE_KEY = 'velopulse_theme';
const DARK_BAR = '#090a0e';
const LIGHT_BAR = '#f2f3f6';

type ThemeModule = typeof import('../theme');

interface Harness {
  theme: ThemeModule;
  store: Map<string, string>;
  html: { setAttribute: ReturnType<typeof vi.fn> };
  meta: { setAttribute: ReturnType<typeof vi.fn> };
  setSystemLight: (light: boolean) => void;
  fireSystemChange: () => void;
}

interface LoadOptions {
  /** Value saved under the theme key; `'throw'` makes localStorage fail. */
  saved?: string | 'throw' | null;
  systemLight?: boolean;
}

async function load({ saved = null, systemLight = false }: LoadOptions = {}): Promise<Harness> {
  const store = new Map<string, string>();
  if (saved !== null && saved !== 'throw') store.set(STORAGE_KEY, saved);

  const storage = {
    getItem: (key: string) => {
      if (saved === 'throw') throw new Error('storage unavailable');
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (saved === 'throw') throw new Error('storage unavailable');
      store.set(key, value);
    },
  };

  let systemIsLight = systemLight;
  const listeners: Array<() => void> = [];
  const media = {
    get matches() {
      return systemIsLight;
    },
    addEventListener: (_type: string, listener: () => void) => {
      listeners.push(listener);
    },
  };

  const html = { setAttribute: vi.fn() };
  const meta = { setAttribute: vi.fn() };
  const doc = {
    documentElement: html,
    querySelector: vi.fn((selector: string) => (selector === 'meta[name="theme-color"]' ? meta : null)),
  };

  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { matchMedia: vi.fn(() => media) });

  vi.resetModules();
  const theme: ThemeModule = await import('../theme');

  return {
    theme,
    store,
    html,
    meta,
    setSystemLight: (light: boolean) => {
      systemIsLight = light;
    },
    fireSystemChange: () => listeners.forEach((listener) => listener()),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('react');
  vi.resetModules();
});

describe('resolveTheme', () => {
  it.each([
    ['light', true, 'light'],
    ['light', false, 'light'],
    ['dark', true, 'dark'],
    ['dark', false, 'dark'],
    ['system', true, 'light'],
    ['system', false, 'dark'],
  ] as const)('choice %s with system light=%s resolves to %s', async (choice, systemLight, expected) => {
    const { theme } = await load({ systemLight });
    expect(theme.resolveTheme(choice, systemLight)).toBe(expected);
  });
});

describe('saved choice', () => {
  it.each(['light', 'dark', 'system'] as const)('restores a valid saved choice %s', async (saved) => {
    const { theme } = await load({ saved });
    expect(theme.getThemeChoice()).toBe(saved);
  });

  it.each(['purple', '', 'LIGHT', '"dark"'])('falls back to system when the saved value is %j', async (saved) => {
    const { theme } = await load({ saved });
    expect(theme.getThemeChoice()).toBe('system');
  });

  it('falls back to system when storage cannot be read', async () => {
    const { theme } = await load({ saved: 'throw' });
    expect(theme.getThemeChoice()).toBe('system');
  });

  it('applies the saved theme to data-theme and the browser bar on load', async () => {
    const { html, meta } = await load({ saved: 'light', systemLight: false });
    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'light');
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', LIGHT_BAR);
  });
});

describe('setThemeChoice', () => {
  it('saves the new choice, applies it to data-theme and the theme-color meta', async () => {
    const { theme, store, html, meta } = await load({ saved: 'light' });

    theme.setThemeChoice('dark');

    expect(theme.getThemeChoice()).toBe('dark');
    expect(store.get(STORAGE_KEY)).toBe('dark');
    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'dark');
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', DARK_BAR);
  });

  it('switches the browser bar to the light background for light', async () => {
    const { theme, store, html, meta } = await load({ saved: 'dark' });

    theme.setThemeChoice('light');

    expect(store.get(STORAGE_KEY)).toBe('light');
    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'light');
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', LIGHT_BAR);
  });

  it('resolves system against the device setting when applied', async () => {
    const { theme, store, html } = await load({ saved: 'dark', systemLight: true });

    theme.setThemeChoice('system');

    expect(store.get(STORAGE_KEY)).toBe('system');
    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'light');
  });

  it('does nothing when the choice is unchanged', async () => {
    const { theme, store, html, meta } = await load({ saved: 'dark' });
    html.setAttribute.mockClear();
    meta.setAttribute.mockClear();
    store.clear();

    theme.setThemeChoice('dark');

    expect(store.has(STORAGE_KEY)).toBe(false);
    expect(html.setAttribute).not.toHaveBeenCalled();
    expect(meta.setAttribute).not.toHaveBeenCalled();
  });

  it('keeps the choice for the session when storage cannot be written', async () => {
    const { theme, html } = await load({ saved: 'throw' });

    theme.setThemeChoice('light');

    expect(theme.getThemeChoice()).toBe('light');
    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'light');
  });
});

describe('system theme changes', () => {
  it('follows the device setting while the choice is system', async () => {
    const { html, meta, setSystemLight, fireSystemChange } = await load({ saved: 'system', systemLight: false });
    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'dark');

    setSystemLight(true);
    fireSystemChange();

    expect(html.setAttribute).toHaveBeenLastCalledWith('data-theme', 'light');
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', LIGHT_BAR);
  });

  it('ignores the device setting when a fixed theme is chosen', async () => {
    const { html, setSystemLight, fireSystemChange } = await load({ saved: 'dark', systemLight: false });
    html.setAttribute.mockClear();

    setSystemLight(true);
    fireSystemChange();

    expect(html.setAttribute).not.toHaveBeenCalled();
  });
});

describe('useDarkBrowserBar', () => {
  it('keeps the browser bar dark while mounted and restores the theme after', async () => {
    // Run the effect at once and keep its cleanup, so the test can "unmount" the screen.
    // The mock must exist before theme.ts is imported, so it is registered first.
    let cleanup: (() => void) | undefined;
    vi.doMock('react', () => ({
      useEffect: (effect: () => void | (() => void)) => {
        cleanup = effect() as (() => void) | undefined;
      },
    }));
    const { theme, meta } = await load({ saved: 'light' });

    theme.useDarkBrowserBar();
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', DARK_BAR);

    cleanup?.();
    expect(meta.setAttribute).toHaveBeenLastCalledWith('content', LIGHT_BAR);
  });
});
