import { expect, test, type Locator, type Page } from '@playwright/test';

// A phone held upright: the app switches to the phone layout under 768 px in
// portrait (src/utils/platform.ts), with the tab bar at the bottom.
test.use({ viewport: { width: 390, height: 844 } });

test('the demo uses the phone layout: bottom bar, every tab, no horizontal scroll', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /try the demo/i }).click();

  // The bottom bar is the navigation that holds the "Plan" tab; the desktop
  // tab list is hidden at this width.
  const bottomBar = page.getByRole('navigation').filter({
    has: page.getByRole('button', { name: 'Plan', exact: true }),
  });
  await expect(bottomBar).toBeVisible();

  // body sets overflow-x: clip, which clamps the document's own scrollWidth to
  // its clientWidth, so the document alone would pass even when a tab overflows.
  // #root is not clipped: its scrollWidth still counts content pushed past the
  // viewport. Measure both.
  const overflowPx = () =>
    page.evaluate(() => {
      const viewport = document.documentElement.clientWidth;
      const root = document.getElementById('root');
      return {
        document: document.documentElement.scrollWidth - viewport,
        root: root ? root.scrollWidth - viewport : 0,
      };
    });

  // Each tab, with a heading or button that only its own screen shows.
  const tabs = [
    { name: 'Today', screen: page.getByRole('heading', { name: /power bests/i }) },
    { name: 'Ride', screen: page.getByRole('button', { name: /start workout/i }) },
    { name: 'Fitness', screen: page.getByRole('heading', { name: /chronic training load/i }) },
    { name: 'Activities', screen: page.getByRole('heading', { name: 'Activities', exact: true }) },
    { name: 'Plan', screen: page.getByRole('heading', { name: /training plan & workouts/i }) },
  ];

  for (const tab of tabs) {
    await bottomBar.getByRole('button', { name: tab.name, exact: true }).click();
    await expect(tab.screen).toBeVisible();
    const overflow = await overflowPx();
    expect(overflow.document, `document overflows horizontally on ${tab.name}`).toBeLessThanOrEqual(0);
    expect(overflow.root, `content overflows horizontally on ${tab.name}`).toBeLessThanOrEqual(0);
  }
});

// Short labels on the phone must be shown whole, in both languages (#373).

/**
 * Every visible text inside the matched blocks, and the ones that are cut: wider
 * than their own box, or than an ancestor that clips them.
 */
const readLabels = (blocks: Locator) =>
  blocks.evaluateAll((roots) => {
    const texts: string[] = [];
    const cut: string[] = [];
    for (const root of roots) {
      for (const el of [root, ...root.querySelectorAll('*')]) {
        const nodes = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        const own = el.getBoundingClientRect();
        // Skips hidden elements and the 1 px boxes meant for screen readers.
        if (!nodes.length || own.width === 1 || !el.checkVisibility()) continue;
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        texts.push(text);
        const boxes = nodes.flatMap((n) => {
          const range = document.createRange();
          range.selectNodeContents(n);
          return [...range.getClientRects()];
        });
        for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
          const clips = getComputedStyle(node).overflowX !== 'visible';
          if (node !== el && !clips) continue;
          const box = node.getBoundingClientRect();
          // Inline elements have no client width: their text box is checked below.
          const tooWide = node.clientWidth > 0 && node.scrollWidth > node.clientWidth;
          const outside = clips && boxes.some((b) => b.left < box.left - 0.5 || b.right > box.right + 0.5);
          if (tooWide || outside) {
            cut.push(`${text} (${node.scrollWidth}px in ${node.clientWidth}px)`);
            break;
          }
        }
      }
    }
    return { texts, cut };
  });

/** The expected labels are on screen, and no text in the blocks is cut. */
const expectWhole = async (blocks: Locator, expected: RegExp[], where: string) => {
  await expect(blocks.first()).toBeVisible();
  const { texts, cut } = await readLabels(blocks);
  for (const label of expected) {
    expect(texts.some((text) => label.test(text)), `${where}: ${label} not found in ${texts.join(' | ')}`).toBe(true);
  }
  expect.soft(cut, `${where}: cut labels`).toEqual([]);
};

const expectNoHorizontalScroll = async (page: Page, where: string) => {
  const overflow = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    return Math.max(
      document.documentElement.scrollWidth - viewport,
      (document.getElementById('root')?.scrollWidth ?? 0) - viewport,
    );
  });
  expect(overflow, `horizontal scroll on ${where}`).toBeLessThanOrEqual(0);
};

const LANGUAGES = [
  {
    locale: 'en-US',
    demo: 'Try the demo',
    today: {
      training: 'Training',
      figures: [/^Fitness 7d$/, /^Load 7d$/, /^Form$/],
      rows: [/^Distance$/, /^Moving Time$/, /^Elevation Gain$/, /^Training Load$/, /^Sleep$/, /^Resting HR$/],
    },
    ride: {
      tab: 'Ride',
      start: 'START WORKOUT',
      cards: [/^Power$/, /^Cadence$/, /^(Heart Rate|HR)$/, /^Speed$/],
      stats: [/^Elapsed$/, /^Distance$/, /^Work$/, /^Calories$/, /^Rem\.$/, /^W′bal$/],
    },
    fitness: {
      tabs: [/^Charts$/, /^Records$/, /^Stretches$/],
      all: 'All charts',
      none: 'No charts',
      some: /^2 of \d+ shown$/,
      only: 'Only',
    },
  },
  {
    locale: 'it-IT',
    demo: 'Prova la demo',
    today: {
      training: 'Allenamento',
      figures: [/^Fitness 7g$/, /^Carico 7g$/, /^Forma$/],
      rows: [/^Distanza$/, /^Tempo in movimento$/, /^Dislivello positivo$/, /^Carico di allenamento$/, /^Sonno$/, /^FC a riposo$/],
    },
    ride: {
      tab: 'Ride',
      start: 'INIZIA ALLENAMENTO',
      cards: [/^Potenza$/, /^Cadenza$/, /^(Frequenza cardiaca|FC)$/, /^Velocità$/],
      stats: [/^Trascorso$/, /^Distanza$/, /^Lavoro$/, /^Calorie$/, /^Rim\.$/, /^W′bal$/],
    },
    fitness: {
      tabs: [/^Grafici$/, /^Record$/, /^Tratti$/],
      all: 'Tutti i grafici',
      none: 'Nessun grafico',
      some: /^2 di \d+ visibili$/,
      only: 'Solo',
    },
  },
];

for (const lang of LANGUAGES) {
  test.describe(`phone labels in ${lang.locale}`, () => {
    test.use({ locale: lang.locale, hasTouch: true });

    test.beforeEach(async ({ page }) => {
      await page.goto('/');
      await page.getByRole('button', { name: lang.demo }).click();
    });

    test('Today: training status and stat rows are whole', async ({ page }) => {
      const training = page
        .getByRole('button')
        .filter({ has: page.getByText(lang.today.training, { exact: true }) });
      await expectWhole(training, lang.today.figures, 'training status');
      await expectWhole(page.locator('#root .border-l-2.min-w-0'), lang.today.rows, 'stat rows');
      await expectNoHorizontalScroll(page, 'Today');
    });

    test('Ride: the cards of a running workout are whole', async ({ page }) => {
      await page.getByRole('navigation').getByRole('button', { name: lang.ride.tab, exact: true }).click();
      const start = page.getByRole('button', { name: lang.ride.start });
      await start.click();
      await expect(start).toBeHidden();
      await expectWhole(page.locator('#root div[class*="aspect-[16/11]"]'), lang.ride.cards, 'metric cards');
      await expectWhole(page.locator('#root div.grid.grid-cols-3'), lang.ride.stats, 'session stats');
      const interval = page.locator('#root div.justify-between').filter({ hasText: /rpm/ }).last();
      await expectWhole(interval, [/rpm|•/], 'interval strip');
      // Nor does a card cut its footer off at the bottom.
      const below = await page.locator('#root div[class*="aspect-[16/11]"]').evaluateAll((cards) =>
        cards
          .filter((card) =>
            [...card.querySelectorAll('*')].some(
              (el) => el.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom + 0.5,
            ),
          )
          .map((card) => card.textContent),
      );
      expect(below, 'cards cut at the bottom').toEqual([]);
      await expectNoHorizontalScroll(page, 'Ride');
    });

    test('Fitness: the chart menu and the tabs are whole', async ({ page }) => {
      await page.getByRole('navigation').getByRole('button', { name: 'Fitness', exact: true }).click();
      const bar = page.locator('#root div.sticky').filter({ has: page.getByRole('tablist') });
      const menuButton = bar.locator('button[aria-haspopup]');
      const items = bar.getByRole('menuitemcheckbox');
      const check = async (label: string | RegExp) => {
        await expect(menuButton).toHaveText(label);
        const whole = label instanceof RegExp ? label : new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
        await expectWhole(bar, [whole, ...lang.fitness.tabs], `menu button "${label}"`);
        await expectNoHorizontalScroll(page, `Fitness, ${label}`);
      };

      await check(lang.fitness.all);

      await menuButton.click();
      await expectWhole(bar, [new RegExp(`^${lang.fitness.only}$`)], 'open menu');
      const names = (await items.allTextContents()).slice(1);
      expect(names.length).toBeGreaterThan(5);

      await items.first().click(); // untick all
      await check(lang.fitness.none);
      await items.nth(1).click();
      await items.nth(2).click();
      await check(lang.fitness.some);

      // One chart alone puts its name on the button.
      for (const [i, name] of names.entries()) {
        await bar.getByRole('button', { name: lang.fitness.only, exact: true }).nth(i).click();
        await check(name);
        await menuButton.click();
      }
    });
  });
}
