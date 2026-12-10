// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const app = {
  isSupabaseMode: false,
  providerConnections: [],
  connectIntervals: vi.fn(),
  disconnectProvider: vi.fn(),
  connectStrava: vi.fn(),
  syncStrava: vi.fn(),
  importGarminFit: vi.fn(),
  isRefreshing: false,
  authUser: null,
};

vi.mock('../../context/AppContext', () => ({
  STRAVA_STATUS_EVENT: 'veloberg:strava-status',
  useApp: () => app,
}));
// The Garmin calls live in database.ts or, after #273, in services/garmin.
vi.mock('../../services/supabase/database', () => ({
  connectGarmin: vi.fn(),
  removeGarminKey: vi.fn(),
  getGarminStatus: vi.fn(async () => ({ allowed: false, keyStored: false })),
}));
vi.mock('../../services/garmin', () => ({
  connectGarmin: vi.fn(),
  removeGarminKey: vi.fn(),
  getGarminStatus: vi.fn(async () => ({ allowed: false, keyStored: false })),
}));

import { DataSourcesCard } from '../../components/DataSourcesCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  app.isSupabaseMode = false;
});

describe('DataSourcesCard', () => {
  it('keeps rendering when the account mode changes while it is shown', () => {
    const container = document.createElement('div');
    root = createRoot(container);
    act(() => root!.render(<DataSourcesCard />));
    expect(container.innerHTML).toBe('');

    app.isSupabaseMode = true;
    expect(() => act(() => root!.render(<DataSourcesCard />))).not.toThrow();
    expect(container.textContent).toContain('Strava');

    app.isSupabaseMode = false;
    expect(() => act(() => root!.render(<DataSourcesCard />))).not.toThrow();
    expect(container.innerHTML).toBe('');
  });

  it('leaves the Strava result in the address alone outside account mode', () => {
    window.history.replaceState(null, '', '/?strava=connected');
    const container = document.createElement('div');
    root = createRoot(container);
    act(() => root!.render(<DataSourcesCard />));
    expect(window.location.search).toBe('?strava=connected');

    app.isSupabaseMode = true;
    act(() => root!.render(<DataSourcesCard />));
    expect(window.location.search).toBe('');
    expect(container.textContent).toContain('Strava connected');
  });
});
