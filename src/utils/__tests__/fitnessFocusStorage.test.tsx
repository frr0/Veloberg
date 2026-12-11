// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppProvider } from '../../context/AppContext';
import { FitnessView } from '../../components/views/FitnessView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FILTER_KEY = 'velopulse_fitness_filter';
const PART_KEY = 'velopulse_fitness_part';

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  window.scrollTo = () => {};
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  localStorage.clear();
});

async function show(focus: Parameters<typeof FitnessView>[0]['focus']) {
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <AppProvider>
        <FitnessView focus={focus} />
      </AppProvider>
    )
  );
}

describe('FitnessView opened on one chart', () => {
  it('leaves the saved chart selection and part as they were', async () => {
    localStorage.setItem(FILTER_KEY, JSON.stringify(['fitness', 'ramp']));
    localStorage.setItem(PART_KEY, 'records');

    await show('hrv');

    expect(JSON.parse(localStorage.getItem(FILTER_KEY)!)).toEqual(['fitness', 'ramp']);
    expect(localStorage.getItem(PART_KEY)).toBe('records');
  });

  it('keeps showing every chart afterwards when that was the choice', async () => {
    await show('hrv');
    expect(localStorage.getItem(FILTER_KEY)).toBeNull();
  });

  it('still saves a part the rider picks while a chart is focused', async () => {
    localStorage.setItem(PART_KEY, 'charts');
    await show('hrv');

    const records = Array.from(host.querySelectorAll('button')).find((b) => /records/i.test(b.textContent ?? ''));
    expect(records).toBeDefined();
    await act(async () => records!.click());

    expect(localStorage.getItem(PART_KEY)).toBe('records');
  });

  it('still saves a chart selection the rider changes while a chart is focused', async () => {
    localStorage.setItem(FILTER_KEY, JSON.stringify(['fitness', 'ramp']));
    await show('hrv');

    const menu = host.querySelector<HTMLButtonElement>('button[aria-haspopup="true"]');
    expect(menu).not.toBeNull();
    await act(async () => menu!.click());
    const all = host.querySelector<HTMLButtonElement>('button[role="menuitemcheckbox"]');
    expect(all?.getAttribute('aria-checked')).toBe('false');
    await act(async () => all!.click());

    // Every chart: stored as no filter at all.
    expect(localStorage.getItem(FILTER_KEY)).toBeNull();
  });
});
