// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/changelog', () => ({
  changelogEntries: () =>
    Array.from({ length: 7 }, (_, i) => ({
      date: `2026-12-0${9 - i}`,
      id: `2026-12-0${9 - i}-c${i}`,
      en: `Change ${i}`,
      it: `Modifica ${i}`,
    })),
}));

import { setLang } from '../../i18n';
import { WhatsNewSection } from '../../components/WhatsNewSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  setLang('en');
});

function render() {
  const div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  act(() => root!.render(<WhatsNewSection />));
  return div;
}

describe('WhatsNewSection', () => {
  it('shows the five newest changes, then all on request', () => {
    setLang('en');
    const div = render();
    expect(div.querySelectorAll('li')).toHaveLength(5);
    expect(div.textContent).toContain('Change 0');
    const more = div.querySelector('button')!;
    expect(more.textContent).toBe('Show all (7)');
    act(() => more.click());
    expect(div.querySelectorAll('li')).toHaveLength(7);
    expect(div.querySelector('time')?.getAttribute('dateTime')).toBe('2026-12-09');
  });

  it('uses the Italian line in Italian', () => {
    setLang('it');
    const div = render();
    expect(div.textContent).toContain('Novità');
    expect(div.textContent).toContain('Modifica 0');
    expect(div.textContent).not.toContain('Change 0');
  });
});
