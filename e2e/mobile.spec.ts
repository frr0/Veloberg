import { expect, test } from '@playwright/test';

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
