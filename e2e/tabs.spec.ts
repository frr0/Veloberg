import { expect, test, type Page } from '@playwright/test';

// The demo is opened from the login screen, then each main tab is opened the
// way a user does it: by clicking the desktop navigation. The Ride tab is only
// opened: the demo has no Bluetooth, so nothing is connected there.

async function enterDemo(page: Page) {
  await page.goto('/');
  const demoButton = page.getByRole('button', { name: /try the demo/i });
  await expect(demoButton).toBeVisible();
  await demoButton.click();
  await expect(demoButton).toBeHidden();
}

// Collects every uncaught page error and every console.error, and fails the
// test at the end if there was any.
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  return errors;
}

async function openTab(page: Page, label: string) {
  const nav = page.getByRole('navigation');
  await nav.getByRole('button', { name: label, exact: true }).click();
}

test.describe('main tabs of the demo', () => {
  test('Today (dashboard) shows the recovery and power sections', async ({ page }) => {
    const errors = watchErrors(page);
    await enterDemo(page);
    await openTab(page, 'Today');

    await expect(page.getByText('Daily Recovery & Readiness')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Power Bests' })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Ride opens the studio without connecting a device', async ({ page }) => {
    const errors = watchErrors(page);
    await enterDemo(page);
    await openTab(page, 'Ride');

    await expect(page.getByRole('main').getByText('Free Ride', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'START', exact: true })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Fitness & Form shows the fitness metrics', async ({ page }) => {
    const errors = watchErrors(page);
    await enterDemo(page);
    await openTab(page, 'Fitness & Form');

    await expect(page.getByText('Fitness (CTL)', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Fatigue (ATL)', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Form (TSB)', { exact: true }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Activities lists the training log', async ({ page }) => {
    const errors = watchErrors(page);
    await enterDemo(page);
    await openTab(page, 'Activities');

    await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible();
    await expect(page.getByPlaceholder('Search activities by name...')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('Training Plan shows the workouts calendar', async ({ page }) => {
    const errors = watchErrors(page);
    await enterDemo(page);
    await openTab(page, 'Training Plan');

    await expect(page.getByRole('heading', { name: 'Training Plan & Workouts' })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
