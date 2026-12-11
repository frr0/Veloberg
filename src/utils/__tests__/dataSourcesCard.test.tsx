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
  authUser: null as { id: string } | null,
  refreshData: vi.fn(async () => undefined),
};

vi.mock('../../context/AppContext', () => ({
  STRAVA_STATUS_EVENT: 'veloberg:strava-status',
  useAuth: () => app,
  useConnections: () => app,
  useTrainingData: () => app,
}));
vi.mock('../../services/garmin', () => ({
  connectGarmin: vi.fn(),
  removeGarminKey: vi.fn(),
  getGarminStatus: vi.fn(async () => ({ allowed: false, keyStored: false })),
}));

const oauth = vi.hoisted(() => ({
  getIntervalsAuthorizeUrl: vi.fn(async (): Promise<string | null> => null),
  openIntervalsConsent: vi.fn(),
}));
vi.mock('../../services/intervals/oauth', () => oauth);

import { DataSourcesCard } from '../../components/DataSourcesCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  app.isSupabaseMode = false;
  app.authUser = null;
  localStorage.clear();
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

  it('offers the Strava archive import also without Strava connected', () => {
    app.isSupabaseMode = true;
    app.authUser = { id: 'user-1' };
    const container = document.createElement('div');
    root = createRoot(container);
    act(() => root!.render(<DataSourcesCard />));
    expect(container.textContent).toContain('Not connected');
    expect(container.textContent).toContain('Import your Strava history');
    expect(container.textContent).toContain('7 days');
  });

  const renderInAccount = () => {
    app.isSupabaseMode = true;
    app.authUser = { id: 'user-1' };
    const container = document.createElement('div');
    root = createRoot(container);
    act(() => root!.render(<DataSourcesCard />));
    return container;
  };
  const clickConnect = async (container: HTMLElement) => {
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Connect')!;
    await act(async () => button.click());
  };

  it('connects Intervals.icu with OAuth when the deployment offers it', async () => {
    oauth.getIntervalsAuthorizeUrl.mockResolvedValueOnce('https://intervals.icu/oauth/authorize?client_id=77');
    const container = renderInAccount();
    await clickConnect(container);
    expect(oauth.openIntervalsConsent).toHaveBeenCalledWith('https://intervals.icu/oauth/authorize?client_id=77');
    expect(container.querySelector('input[type="password"], input[placeholder*="API Key"]')).toBeNull();
  });

  it('falls back to the API key form without OAuth on the deployment', async () => {
    oauth.getIntervalsAuthorizeUrl.mockResolvedValueOnce(null);
    oauth.openIntervalsConsent.mockClear();
    const container = renderInAccount();
    await clickConnect(container);
    expect(oauth.openIntervalsConsent).not.toHaveBeenCalled();
    expect(container.querySelector('input[placeholder*="API Key"]')).not.toBeNull();
  });

  it('shows the error when the OAuth start fails, and opens no form', async () => {
    oauth.getIntervalsAuthorizeUrl.mockRejectedValueOnce(new Error('Invalid session.'));
    const container = renderInAccount();
    await clickConnect(container);
    expect(container.textContent).toContain('Invalid session.');
    expect(container.querySelector('input[placeholder*="API Key"]')).toBeNull();
  });

  it('shows the Intervals.icu OAuth result once and clears it from the address', () => {
    window.history.replaceState(null, '', '/?intervals=cancelled');
    const container = renderInAccount();
    expect(container.textContent).toContain('Intervals.icu authorization was cancelled.');
    expect(window.location.search).toBe('');
  });
});
