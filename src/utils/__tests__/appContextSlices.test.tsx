// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AppProvider,
  useApp,
  useAuth,
  useConnections,
  useRiderSettings,
  useTrainingData,
} from '../../context/AppContext';
import { LIBRARY_WORKOUTS } from '../../services/workout/library';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  localStorage.clear();
});

describe('AppProvider slices', () => {
  it('re-renders only the readers of the part that changed', async () => {
    const renders = { auth: 0, settings: 0, connections: 0, data: 0, all: 0 };
    let data: ReturnType<typeof useTrainingData> | null = null;
    let auth: ReturnType<typeof useAuth> | null = null;
    let all: ReturnType<typeof useApp> | null = null;
    const AuthReader = () => {
      auth = useAuth();
      renders.auth++;
      return null;
    };
    const SettingsReader = () => {
      useRiderSettings();
      renders.settings++;
      return null;
    };
    const ConnectionsReader = () => {
      useConnections();
      renders.connections++;
      return null;
    };
    const DataReader = () => {
      data = useTrainingData();
      renders.data++;
      return null;
    };
    const AllReader = () => {
      all = useApp();
      renders.all++;
      return null;
    };

    root = createRoot(document.createElement('div'));
    await act(async () =>
      root!.render(
        <AppProvider>
          <AuthReader />
          <SettingsReader />
          <ConnectionsReader />
          <DataReader />
          <AllReader />
        </AppProvider>
      )
    );
    await act(async () => auth!.loginDemo());
    expect(auth!.credentials?.isDemo).toBe(true);
    expect(all!.credentials).toBe(auth!.credentials);
    expect(all!.activities).toBe(data!.activities);

    const before = { ...renders };
    const eventsBefore = data!.events.length;
    await act(async () => data!.addPlannedWorkouts([{ date: '2026-12-20', workout: LIBRARY_WORKOUTS[0] }]));

    expect(data!.events.length).toBe(eventsBefore + 1);
    expect(renders.data).toBeGreaterThan(before.data);
    expect(renders.all).toBeGreaterThan(before.all);
    expect(renders.auth).toBe(before.auth);
    expect(renders.settings).toBe(before.settings);
    expect(renders.connections).toBe(before.connections);
  });

  it('refuses a narrow hook outside the provider', () => {
    const Lonely = () => {
      useRiderSettings();
      return null;
    };
    root = createRoot(document.createElement('div'));
    expect(() => act(() => root!.render(<Lonely />))).toThrow('useRiderSettings must be used within an AppProvider');
  });
});
